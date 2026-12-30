import tinycolor from "tinycolor2";
import { reactive, watch } from "vue";

import { g2l, getUnitDistance, l2g, l2gz, toRadians } from "../../../core/conversions";
import { toGP } from "../../../core/geometry";
import type { GlobalPoint, LocalPoint } from "../../../core/geometry";
import { DEFAULT_GRID_SIZE, DEFAULT_HEX_RADIUS, getClosestCellCenter, GridType } from "../../../core/grid";
import type { LocalId } from "../../../core/id";
import { InvalidationMode, NO_SYNC, SERVER_SYNC, SyncMode, UI_SYNC } from "../../../core/models/types";
import { uuidv4 } from "../../../core/utils";
import { i18n } from "../../../i18n";
import { sendShapePositionUpdate, sendShapeSizeUpdate } from "../../api/emits/shape/core";
import { socket } from "../../api/socket";
import { dropId, getGlobalId, getShape } from "../../id";
import type { ILayer } from "../../interfaces/layer";
import type { IShape } from "../../interfaces/shape";
import { LayerName } from "../../models/floor";
import type { ShapeOptions } from "../../models/shapes";
import { ToolName } from "../../models/tools";
import type { ITool, ToolPermission } from "../../models/tools";
import { Circle } from "../../shapes/variants/circle";
import { createHexPolygon } from "../../shapes/variants/hex";
import { Polygon } from "../../shapes/variants/polygon";
import { Rect } from "../../shapes/variants/rect";
import { accessSystem } from "../../systems/access";
import { chatSystem } from "../../systems/chat";
import { floorSystem } from "../../systems/floors";
import { floorState } from "../../systems/floors/state";
import { gameState } from "../../systems/game/state";
import { playerSystem } from "../../systems/players";
import { propertiesSystem } from "../../systems/properties";
import { getProperties } from "../../systems/properties/state";
import { selectedSystem } from "../../systems/selected";
import { locationSettingsSystem } from "../../systems/settings/location";
import { locationSettingsState } from "../../systems/settings/location/state";
import { trackerSystem } from "../../systems/trackers";
import { visionState } from "../../vision/state";
import { SelectFeatures } from "../models/select";
import { Tool } from "../tool";
import { activateTool } from "../tools";

import {
    applyHpToValue,
    isHpVisibleToViewer,
    isTokenVisibleToViewer,
    pickHpTracker,
    spellAreaGeometryFromShape,
    tokenInSpellArea,
} from "./spellTargets";

type SpellAreaOptions = NonNullable<ShapeOptions["spellArea"]>;

interface SpellEditSnapshot {
    shape: IShape;
    refPoint: GlobalPoint;
    center: GlobalPoint;
    angle: number;
    radius?: number;
    width?: number;
    height?: number;
    vertices?: GlobalPoint[];
    spellArea: SpellAreaOptions;
    fillColour: string;
    strokeColour: string[];
    isInvisible: boolean;
}

export const SpellShape = {
    Square: "square",
    Circle: "circle",
    Cone: "cone",
    Hex: "hex",
} as const;

export type SpellShape = (typeof SpellShape)[keyof typeof SpellShape];

// Token dentro da area desenhada, ja filtrado pelo que quem olha pode
// ver. hp so vem preenchido quando quem olha pode ver o HP dele.
export interface SpellTargetInfo {
    id: LocalId;
    name: string;
    isInvisible: boolean;
    hp?: { value: number; max: number };
    hpSource: "ficha" | "tracker" | "none";
}

export interface SpellApplyResult {
    applied: string[];
    skipped: string[];
    failed: string[];
}

class SpellTool extends Tool implements ITool {
    readonly toolName = ToolName.Spell;
    readonly toolTranslation = i18n.global.t("tool.Spell");

    shape?: IShape;

    state = reactive<{
        selectedSpellShape: SpellShape;
        showPublic: boolean;
        oddHexOrientation: boolean;
        isEditing: boolean;
        interactionMode: "create" | "edit";
        colour: string;
        size: number;
        areaActive: boolean;
        targets: SpellTargetInfo[];
    }>({
        selectedSpellShape: SpellShape.Square,
        showPublic: true,
        oddHexOrientation: false,
        isEditing: false,
        interactionMode: "create",
        areaActive: false,
        targets: [],

        colour: "rgb(63, 127, 191)",
        size: 5,
    });

    private dragging = false;
    private editSnapshot?: SpellEditSnapshot;
    private replacedShapes: IShape[] = [];
    private replacingShape = false;
    private appliedSize = 0;
    private aimStart?: GlobalPoint;
    private aimEnd?: GlobalPoint;
    private aimLayer?: ILayer;
    private highlightLayer?: ILayer;
    private targetFrame?: number;
    private targetSignature = "";
    private highlightSignature = "";

    private readonly drawAimGuide = (ctx: CanvasRenderingContext2D): void => {
        if (this.aimStart === undefined || this.aimEnd === undefined) return;

        const start = g2l(this.aimStart);
        const end = g2l(this.aimEnd);
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const arrowLength = 8;

        ctx.save();
        ctx.strokeStyle = this.state.colour;
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(
            end.x - arrowLength * Math.cos(angle - Math.PI / 6),
            end.y - arrowLength * Math.sin(angle - Math.PI / 6),
        );
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(
            end.x - arrowLength * Math.cos(angle + Math.PI / 6),
            end.y - arrowLength * Math.sin(angle + Math.PI / 6),
        );
        ctx.stroke();
        ctx.restore();
    };

    // Anel em volta de cada token pego pela area, desenhado na camada de
    // desenho para ficar acima dos tokens. Invisivel (so o mestre ve)
    // entra tracejado.
    private readonly drawTargetHighlights = (ctx: CanvasRenderingContext2D): void => {
        for (const target of this.state.targets) {
            const shape = getShape(target.id);
            if (shape === undefined) continue;
            const bounds = shape.getBoundingBox();
            const topLeft = g2l(bounds.topLeft);
            const bottomRight = g2l(toGP(bounds.topLeft.x + bounds.w, bounds.topLeft.y + bounds.h));
            const pad = 4;
            ctx.save();
            ctx.strokeStyle = "#f59e0b";
            ctx.lineWidth = 3;
            ctx.setLineDash(target.isInvisible ? [6, 4] : []);
            ctx.beginPath();
            ctx.roundRect(
                topLeft.x - pad,
                topLeft.y - pad,
                bottomRight.x - topLeft.x + pad * 2,
                bottomRight.y - topLeft.y + pad * 2,
                8,
            );
            ctx.stroke();
            ctx.restore();
        }
    };

    get permittedTools(): ToolPermission[] {
        return [
            {
                name: ToolName.Select,
                features: {
                    enabled: this.state.isEditing
                        ? [SelectFeatures.Context, SelectFeatures.Drag, SelectFeatures.Resize, SelectFeatures.Rotate]
                        : [SelectFeatures.Context],
                },
            },
        ];
    }

    constructor() {
        super();
        watch(
            () => this.state.size,
            () => {
                if (this.shape !== undefined) this.drawShape();
            },
        );
        watch(
            () => this.state.oddHexOrientation,
            () => {
                if (this.shape !== undefined) this.drawShape();
            },
        );
        watch(
            () => this.state.selectedSpellShape,
            () => {
                if (this.shape !== undefined) this.drawShape();
            },
        );
        watch(
            () => this.state.colour,
            () => {
                if (this.shape !== undefined) this.drawShape();
            },
        );
        watch(
            () => this.state.showPublic,
            () => {
                if (this.shape !== undefined) this.drawShape(true);
            },
        );
    }

    // Recalcula quem esta dentro da area. A lista respeita camada do
    // mestre e token invisivel para quem nao e mestre de verdade, e o
    // HP so entra quando quem olha pode ve-lo. Desenhar a area nunca
    // aplica dano sozinho: aplicar e acao separada, com confirmacao
    // no painel.
    refreshTargets(): void {
        const shape = this.shape;
        const floor = floorState.currentFloor.value;
        if (shape === undefined || floor === undefined) {
            this.clearTargets();
            return;
        }
        const area = spellAreaGeometryFromShape(shape);
        if (area === undefined) {
            this.clearTargets();
            return;
        }

        const isDm = gameState.raw.isDm;
        const isFakePlayer = gameState.raw.isFakePlayer;
        const targets: SpellTargetInfo[] = [];
        const highlightParts: string[] = [];
        for (const layerName of [LayerName.Tokens, LayerName.Dm]) {
            const layer = floorSystem.getLayer(floor, layerName);
            if (layer === undefined) continue;
            for (const token of layer.getShapes({ onlyInView: false })) {
                if (token.id === shape.id) continue;
                if (token.options.spellArea !== undefined) continue;
                if ((token.options.UiHelper ?? false) || (token.options.skipDraw ?? false)) continue;
                const props = getProperties(token.id);
                if (props === undefined) continue;
                const hasVisionAccess = accessSystem.hasAccessTo(token.id, "vision", true);
                if (
                    !isTokenVisibleToViewer({
                        layerName,
                        isInvisible: props.isInvisible,
                        isDm,
                        isFakePlayer,
                        hasVisionAccess,
                    })
                ) {
                    continue;
                }
                const bounds = token.getBoundingBox();
                if (
                    !tokenInSpellArea(area, {
                        x: bounds.topLeft.x,
                        y: bounds.topLeft.y,
                        w: bounds.w,
                        h: bounds.h,
                    })
                ) {
                    continue;
                }
                // Com nevoa de guerra ativa, player nao descobre token
                // escondido desenhando area por cima dele.
                if (
                    (!isDm || isFakePlayer) &&
                    !hasVisionAccess &&
                    locationSettingsState.raw.fullFow.value &&
                    locationSettingsSystem.isLosActive() &&
                    !visionState.isInVision(g2l(token.center))
                ) {
                    continue;
                }
                targets.push(this.describeTarget(token, props.name, props.isInvisible, hasVisionAccess));
                highlightParts.push(
                    `${token.id}:${Math.round(bounds.topLeft.x)},${Math.round(bounds.topLeft.y)},${Math.round(bounds.w)},${Math.round(bounds.h)}`,
                );
            }
        }
        targets.sort((a, b) => a.name.localeCompare(b.name));

        this.state.areaActive = true;
        const signature = JSON.stringify(targets);
        if (signature !== this.targetSignature) {
            this.targetSignature = signature;
            this.state.targets = targets;
        }
        this.ensureHighlightLayer();
        const highlightSignature = highlightParts.join("|");
        if (highlightSignature !== this.highlightSignature) {
            this.highlightSignature = highlightSignature;
            this.highlightLayer?.invalidate(true);
        }
    }

    private describeTarget(
        token: IShape,
        name: string,
        isInvisible: boolean,
        hasVisionAccess: boolean,
    ): SpellTargetInfo {
        const isDm = gameState.raw.isDm;
        const isFakePlayer = gameState.raw.isFakePlayer;
        const ficha = token.options.dndchanFicha;
        if (typeof token.options.dndchanCharacterId === "string" && ficha?.vidaAtual !== undefined) {
            const canSeeHp = isHpVisibleToViewer({
                trackerVisible: false,
                isDm,
                isFakePlayer,
                hasVisionAccess,
            });
            return {
                id: token.id,
                name,
                isInvisible,
                hpSource: "ficha",
                ...(canSeeHp ? { hp: { value: ficha.vidaAtual, max: ficha.vidaTotalCalculada ?? 0 } } : {}),
            };
        }
        const hpTracker = pickHpTracker(trackerSystem.getAll(token.id));
        if (hpTracker !== undefined) {
            const canSeeHp = isHpVisibleToViewer({
                trackerVisible: hpTracker.visible,
                isDm,
                isFakePlayer,
                hasVisionAccess,
            });
            return {
                id: token.id,
                name,
                isInvisible,
                hpSource: "tracker",
                ...(canSeeHp ? { hp: { value: hpTracker.value, max: hpTracker.maxvalue } } : {}),
            };
        }
        return { id: token.id, name, isInvisible, hpSource: "none" };
    }

    private ensureHighlightLayer(): void {
        const floor = floorState.currentFloor.value;
        const layer = floor === undefined ? undefined : floorSystem.getLayer(floor, LayerName.Draw);
        if (layer === this.highlightLayer) return;
        this.highlightLayer?.unregisterDrawCallback(this.drawTargetHighlights);
        this.highlightLayer?.invalidate(true);
        this.highlightLayer = layer;
        this.highlightLayer?.registerDrawCallback(this.drawTargetHighlights);
    }

    private clearTargets(): void {
        this.state.areaActive = false;
        if (this.state.targets.length > 0) this.state.targets = [];
        this.targetSignature = "";
        this.highlightSignature = "";
        this.highlightLayer?.unregisterDrawCallback(this.drawTargetHighlights);
        this.highlightLayer?.invalidate(true);
        this.highlightLayer = undefined;
    }

    // Enquanto a area existe, acompanha movimento dela e dos tokens,
    // inclusive arrastar, girar e redimensionar pela ferramenta de
    // selecao no modo de edicao, que nao avisa esta ferramenta.
    private startTargetTracking(): void {
        this.refreshTargets();
        if (this.targetFrame !== undefined || typeof requestAnimationFrame !== "function") return;
        const tick = (): void => {
            this.targetFrame = undefined;
            if (this.shape === undefined) return;
            this.refreshTargets();
            this.targetFrame = requestAnimationFrame(tick);
        };
        this.targetFrame = requestAnimationFrame(tick);
    }

    private stopTargetTracking(): void {
        if (this.targetFrame !== undefined) cancelAnimationFrame(this.targetFrame);
        this.targetFrame = undefined;
        this.clearTargets();
    }

    // Aplica dano ou cura nos tokens escolhidos no painel, depois da
    // confirmacao explicita de quem clicou. Ficha vinculada usa o
    // mesmo caminho de HP do painel da ficha; token comum usa o
    // tracker de HP dele. Quem nao tem nenhum dos dois fica de fora e
    // volta em skipped, sem chute.
    async applyHpToTargets(
        kind: "damage" | "heal",
        amount: number,
        picks: ReadonlyMap<LocalId, number>,
    ): Promise<SpellApplyResult> {
        const result: SpellApplyResult = { applied: [], skipped: [], failed: [] };
        const fichaJobs: Promise<void>[] = [];
        for (const target of this.state.targets) {
            const factor = picks.get(target.id) ?? 0;
            if (factor <= 0) continue;
            const value = Math.floor(amount * factor);
            const token = getShape(target.id);
            if (token === undefined) {
                result.failed.push(target.name);
                continue;
            }
            const characterId = token.options.dndchanCharacterId;
            const globalId = getGlobalId(target.id);
            if (typeof characterId === "string" && globalId !== undefined) {
                fichaJobs.push(
                    (async (): Promise<void> => {
                        try {
                            const response = (await Promise.race([
                                socket.emitWithAck("Character.Hp.Adjust", {
                                    shape: globalId,
                                    characterId,
                                    kind,
                                    amount: value,
                                }),
                                new Promise((_, reject) => {
                                    window.setTimeout(() => reject(new Error("timeout")), 8000);
                                }),
                            ])) as { ok?: boolean };
                            if (response?.ok !== true) {
                                result.failed.push(target.name);
                                return;
                            }
                            const ficha = token.options.dndchanFicha;
                            if (ficha?.vidaAtual !== undefined) {
                                ficha.vidaAtual = applyHpToValue(
                                    ficha.vidaAtual,
                                    ficha.vidaTotalCalculada ?? 0,
                                    kind,
                                    value,
                                );
                            }
                            result.applied.push(target.name);
                        } catch (error) {
                            console.error("Não foi possível ajustar a vida do token.", error);
                            result.failed.push(target.name);
                        }
                    })(),
                );
                continue;
            }
            const hpTracker = pickHpTracker(trackerSystem.getAll(target.id));
            if (hpTracker === undefined) {
                result.skipped.push(target.name);
                continue;
            }
            trackerSystem.update(
                target.id,
                hpTracker.uuid,
                { value: applyHpToValue(hpTracker.value, hpTracker.maxvalue, kind, value) },
                SERVER_SYNC,
            );
            result.applied.push(target.name);
        }
        await Promise.all(fichaJobs);
        this.refreshTargets();
        return result;
    }

    // Pedir salvaguarda e so o pedido no chat, com nomes, atributo e
    // CD. Nenhuma rolagem nem dano automatico sai daqui.
    requestSavingThrow(text: string): void {
        chatSystem.addMessage(uuidv4(), playerSystem.getCurrentPlayer()?.name ?? "?", [text], true);
    }

    drawShape(syncChanged = false): void {
        if (this.shape === undefined || this.state.size <= 0) return;
        if (this.replacingShape) return;

        if (this.state.isEditing) {
            this.applyEditSettings();
            return;
        }

        const layer = floorState.currentLayer.value!;
        const center = this.shape.center;
        const angle = this.shape.angle;
        const oldShape = this.shape;
        const syncMode = this.state.showPublic !== syncChanged ? SyncMode.TEMP_SYNC : SyncMode.NO_SYNC;
        layer.removeShape(oldShape, { sync: syncMode, recalculate: false, dropShapeId: true });

        this.shape = this.createShape(center);
        this.shape.angle = angle;
        this.applyAppearance();
        this.grantEditAccess();
        layer.addShape(
            this.shape,
            this.state.showPublic ? SyncMode.TEMP_SYNC : SyncMode.NO_SYNC,
            InvalidationMode.NORMAL,
        );
        this.startTargetTracking();
    }

    private createShape(center: GlobalPoint): IShape {
        switch (this.state.selectedSpellShape) {
            case SpellShape.Circle:
                return new Circle(center, getUnitDistance(this.state.size), { isSnappable: false });
            case SpellShape.Square: {
                const sideLength = getUnitDistance(this.state.size);
                const shape = new Rect(center, sideLength, sideLength, { isSnappable: false });
                shape.center = center;
                return shape;
            }
            case SpellShape.Cone:
                return new Circle(center, getUnitDistance(this.state.size), {
                    viewingAngle: toRadians(60),
                    isSnappable: false,
                });
            case SpellShape.Hex:
                return createHexPolygon(
                    center,
                    this.state.size,
                    {
                        type: locationSettingsState.raw.gridType.value,
                        oddHexOrientation: this.state.oddHexOrientation,
                        radius: DEFAULT_HEX_RADIUS,
                    },
                    { isSnappable: false },
                );
            default:
                throw new Error("Unsupported spell shape: " + this.state.selectedSpellShape);
        }
    }

    private applyAppearance(): void {
        if (this.shape === undefined) return;

        const fill = tinycolor(this.state.colour);
        fill.setAlpha(fill.getAlpha() * 0.7);
        propertiesSystem.setFillColour(this.shape.id, fill.toRgbString(), NO_SYNC);
        propertiesSystem.setStrokeColour(this.shape.id, this.state.colour, NO_SYNC);
        this.shape.options.spellArea = this.getSpellAreaOptions();
    }

    private grantEditAccess(): void {
        if (this.shape === undefined) return;

        accessSystem.addAccess(
            this.shape.id,
            playerSystem.getCurrentPlayer()!.name,
            { edit: true, movement: true, vision: false },
            UI_SYNC,
        );
    }

    onSelect(): Promise<void> {
        if (
            locationSettingsState.raw.gridType.value === GridType.Square &&
            this.state.selectedSpellShape === SpellShape.Hex
        ) {
            this.state.selectedSpellShape = SpellShape.Square;
        }
        return Promise.resolve();
    }

    async onDeselect(): Promise<void> {
        await this.close({ dropShapeId: false, deselectTool: false });
        this.state.interactionMode = "create";
    }

    async onDown(lp: LocalPoint, _event: MouseEvent | TouchEvent | undefined): Promise<void> {
        const point = this.snapToGrid(l2g(lp));
        const existingSpell = this.findSpellAt(point);

        if (this.state.interactionMode === "edit") {
            const rawPoint = l2g(lp);
            if (this.state.isEditing && this.shape !== undefined) {
                const onHandle = this.shape.getPointIndex(rawPoint, l2gz(5)) >= 0;
                const onCurrentSpell =
                    existingSpell?.id === this.shape.id ||
                    (existingSpell === undefined && this.shape.contains(rawPoint));
                if (onHandle || onCurrentSpell) return;

                if (existingSpell !== undefined) {
                    await this.close({ dropShapeId: false, deselectTool: false });
                    this.beginEdit(existingSpell);
                }
                return;
            }

            if (existingSpell !== undefined) this.beginEdit(existingSpell);
            return;
        }

        if (existingSpell !== undefined) {
            this.beginEdit(existingSpell);
            return;
        }

        if (this.state.isEditing) await this.close({ dropShapeId: false, deselectTool: false });
        if (this.shape !== undefined) return;

        this.dragging = true;
        this.shape = this.createShape(point);
        this.applyAppearance();
        this.grantEditAccess();
        floorState.currentLayer.value!.addShape(
            this.shape,
            this.state.showPublic ? SyncMode.TEMP_SYNC : SyncMode.NO_SYNC,
            InvalidationMode.NORMAL,
        );
        this.startAimGuide(point, point);
        this.startTargetTracking();
    }

    async onUp(): Promise<void> {
        if (this.state.isEditing) {
            this.syncSizeFromShape();
            return;
        }
        if (!this.dragging) return Promise.resolve();
        this.dragging = false;
        const placedShape = this.shape;
        await this.close({ dropShapeId: false, deselectTool: false });
        if (placedShape !== undefined) this.beginEdit(placedShape);
    }

    onMove(lp: LocalPoint): Promise<void> {
        if (this.state.isEditing) return Promise.resolve();
        if (this.shape === undefined) return Promise.resolve();

        const endPoint = this.snapToGrid(l2g(lp));
        const layer = floorState.currentLayer.value!;
        this.updateAimGuide(endPoint);

        if (this.state.selectedSpellShape === SpellShape.Cone) {
            const center = g2l(this.shape.center);
            this.shape.angle = -Math.atan2(lp.y - center.y, center.x - lp.x) + Math.PI;
            if (this.shape instanceof Circle) {
                this.shape.r = Math.max(
                    Math.hypot(endPoint.x - this.shape.center.x, endPoint.y - this.shape.center.y),
                    getUnitDistance(0.1),
                );
                const spellArea = this.shape.options.spellArea;
                if (spellArea !== undefined) {
                    spellArea.size = (this.shape.r / DEFAULT_GRID_SIZE) * locationSettingsState.raw.unitSize.value;
                }
                if (this.state.showPublic) sendShapeSizeUpdate({ shape: this.shape, temporary: true });
            }
        } else {
            this.shape.center = endPoint;
        }

        if (this.state.showPublic) sendShapePositionUpdate([this.shape], true);
        layer.invalidate(true);
        return Promise.resolve();
    }

    private snapToGrid(point: GlobalPoint): GlobalPoint {
        return getClosestCellCenter(point, locationSettingsState.raw.gridType.value);
    }

    private findSpellAt(point: GlobalPoint): IShape | undefined {
        const layer = floorState.currentLayer.value;
        if (layer === undefined) return undefined;

        const shapes = layer.getShapes({ onlyInView: true });
        for (let i = shapes.length - 1; i >= 0; i--) {
            const shape = shapes[i]!;
            if (shape.options.spellArea === undefined || !shape.contains(point)) continue;
            if (!accessSystem.hasAccessTo(shape.id, "edit")) continue;
            return shape;
        }
        return undefined;
    }

    private beginEdit(shape: IShape): void {
        const metadata = shape.options.spellArea;
        if (metadata === undefined) return;

        const properties = getProperties(shape.id)!;
        this.editSnapshot = {
            shape,
            refPoint: toGP(shape.refPoint.x, shape.refPoint.y),
            center: toGP(shape.center.x, shape.center.y),
            angle: shape.angle,
            ...(shape instanceof Circle ? { radius: shape.r } : {}),
            ...(shape instanceof Rect ? { width: shape.w, height: shape.h } : {}),
            ...(shape instanceof Polygon ? { vertices: shape.vertices.map((vertex) => toGP(vertex.x, vertex.y)) } : {}),
            spellArea: { ...metadata },
            fillColour: properties.fillColour,
            strokeColour: [...properties.strokeColour],
            isInvisible: properties.isInvisible,
        };

        this.shape = shape;
        this.appliedSize = metadata.size;
        this.state.selectedSpellShape = metadata.shape;
        this.state.size = metadata.size;
        this.state.colour = metadata.colour;
        this.state.showPublic = metadata.showPublic;
        this.state.oddHexOrientation = metadata.oddHexOrientation;
        this.state.isEditing = true;
        this.state.interactionMode = "edit";
        propertiesSystem.setIsInvisible(shape.id, false, NO_SYNC);
        selectedSystem.set(shape.id);
        this.startTargetTracking();
    }

    setSpellShape(spellShape: SpellShape): void {
        if (this.state.selectedSpellShape === spellShape) return;
        if (!this.state.isEditing || this.shape === undefined) {
            this.state.selectedSpellShape = spellShape;
            this.drawShape();
            return;
        }

        const oldShape = this.shape;
        const layer = oldShape.layer;
        if (layer === undefined) throw new Error("Cannot change an area effect without an active layer.");
        const oldProperties = getProperties(oldShape.id);
        if (oldProperties === undefined) throw new Error("Cannot change an area effect without shape properties.");

        const unitSize = locationSettingsState.raw.unitSize.value;
        const oldSizeInLocationUnits =
            this.state.selectedSpellShape === SpellShape.Hex ? this.state.size * unitSize : this.state.size;
        const nextSize =
            spellShape === SpellShape.Hex
                ? Math.max(1, Math.round(oldSizeInLocationUnits / unitSize))
                : oldSizeInLocationUnits;
        const center = toGP(oldShape.center.x, oldShape.center.y);
        const angle = oldShape.angle;

        this.replacingShape = true;
        this.state.selectedSpellShape = spellShape;
        this.state.size = nextSize;
        const nextShape = this.createShape(toGP(center.x, center.y));
        nextShape.angle = angle;
        nextShape.options = { ...oldShape.options };
        propertiesSystem.import(
            nextShape.id,
            {
                ...oldProperties,
                size: { ...oldProperties.size },
                strokeColour: [...oldProperties.strokeColour],
                variants: oldProperties.variants?.map((variant) => ({ ...variant })),
            },
            "load",
        );
        accessSystem.import(nextShape.id, accessSystem.export(oldShape.id), "load");
        this.shape = nextShape;
        this.appliedSize = nextSize;
        this.applyAppearance();
        this.grantEditAccess();

        layer.removeShape(oldShape, { sync: SyncMode.FULL_SYNC, recalculate: false, dropShapeId: false });
        layer.addShape(nextShape, SyncMode.FULL_SYNC, InvalidationMode.NORMAL);
        this.replacedShapes.push(oldShape);
        selectedSystem.set(nextShape.id);
        this.replacingShape = false;
        this.refreshTargets();
    }

    async setInteractionMode(mode: "create" | "edit"): Promise<void> {
        if (mode === this.state.interactionMode) return;
        if (mode === "create" && this.state.isEditing) {
            await this.close({ dropShapeId: false, deselectTool: false });
        }
        this.state.interactionMode = mode;
    }

    getSizeInFeet(): number {
        const isHex = this.state.selectedSpellShape === SpellShape.Hex;
        const unitInFeet = this.getUnitInFeet();
        return this.state.size * (isHex ? locationSettingsState.raw.unitSize.value : 1) * unitInFeet;
    }

    setSizeInFeet(sizeInFeet: number): void {
        if (!Number.isFinite(sizeInFeet) || sizeInFeet <= 0) return;
        const unitInFeet = this.getUnitInFeet();
        const isHex = this.state.selectedSpellShape === SpellShape.Hex;
        const size = sizeInFeet / unitInFeet / (isHex ? locationSettingsState.raw.unitSize.value : 1);
        this.setSize(size, isHex);
    }

    getSizeInMeters(): number {
        return this.getSizeInFeet() * 0.3048;
    }

    setSizeInMeters(sizeInMeters: number): void {
        if (!Number.isFinite(sizeInMeters) || sizeInMeters <= 0) return;
        this.setSizeInFeet(sizeInMeters / 0.3048);
    }

    private setSize(size: number, isHex: boolean): void {
        this.state.size = isHex ? Math.max(1, Math.round(size)) : size;
    }

    private getUnitInFeet(): number {
        const unit = locationSettingsState.raw.unitSizeUnit.value.trim().toLowerCase();
        return ["m", "meter", "meters", "metre", "metres"].includes(unit) ? 1 / 0.3048 : 1;
    }

    private syncSizeFromShape(): void {
        if (this.shape === undefined || !this.state.isEditing) return;

        const unitSize = locationSettingsState.raw.unitSize.value;
        if (this.shape instanceof Circle) {
            this.state.size = (this.shape.r / DEFAULT_GRID_SIZE) * unitSize;
        } else if (this.shape instanceof Rect) {
            this.state.size = (Math.max(this.shape.w, this.shape.h) / DEFAULT_GRID_SIZE) * unitSize;
        } else if (this.shape instanceof Polygon && this.state.selectedSpellShape === SpellShape.Hex) {
            const points = this.shape.points;
            const xValues = points.map(([x]) => x);
            const yValues = points.map(([, y]) => y);
            const width = Math.max(...xValues) - Math.min(...xValues);
            const height = Math.max(...yValues) - Math.min(...yValues);
            this.state.size = Math.max(1, Math.round(Math.max(width, height) / DEFAULT_GRID_SIZE));
        }

        this.appliedSize = this.state.size;
        this.shape.options.spellArea = this.getSpellAreaOptions();
    }

    private applyEditSettings(): void {
        if (this.shape === undefined || this.editSnapshot === undefined || this.state.size <= 0) return;

        const center = this.shape.center;
        if (this.shape instanceof Circle) {
            this.shape.r = getUnitDistance(this.state.size);
            this.shape.viewingAngle = this.state.selectedSpellShape === SpellShape.Cone ? toRadians(60) : null;
        } else if (this.shape instanceof Rect) {
            const sideLength = getUnitDistance(this.state.size);
            this.shape.w = sideLength;
            this.shape.h = sideLength;
            this.shape.center = center;
        } else if (this.shape instanceof Polygon && this.appliedSize > 0) {
            const scale = this.state.size / this.appliedSize;
            this.shape.vertices = this.shape.vertices.map((vertex) =>
                toGP(center.x + (vertex.x - center.x) * scale, center.y + (vertex.y - center.y) * scale),
            );
        }

        this.appliedSize = this.state.size;
        this.applyAppearance();
        if (this.state.showPublic) sendShapeSizeUpdate({ shape: this.shape, temporary: true });
        this.shape.layer?.invalidate(true);
        this.refreshTargets();
    }

    private getSpellAreaOptions(): SpellAreaOptions {
        return {
            shape: this.state.selectedSpellShape,
            size: this.state.size,
            colour: this.state.colour,
            showPublic: this.state.showPublic,
            oddHexOrientation: this.state.oddHexOrientation,
        };
    }

    private startAimGuide(start: GlobalPoint, end: GlobalPoint): void {
        this.aimStart = start;
        this.aimEnd = end;
        this.aimLayer = this.shape?.layer;
        this.aimLayer?.registerDrawCallback(this.drawAimGuide);
        this.aimLayer?.invalidate(true);
    }

    private updateAimGuide(end: GlobalPoint): void {
        this.aimEnd = end;
        this.aimLayer?.invalidate(true);
    }

    private stopAimGuide(): void {
        this.aimLayer?.unregisterDrawCallback(this.drawAimGuide);
        this.aimLayer?.invalidate(true);
        this.aimLayer = undefined;
        this.aimStart = undefined;
        this.aimEnd = undefined;
    }

    private restoreEditSnapshot(): void {
        if (this.shape === undefined || this.editSnapshot === undefined) return;
        const snapshot = this.editSnapshot;
        const currentShape = this.shape;
        const restoreShape = snapshot.shape;
        const layer = currentShape.layer ?? restoreShape.layer;
        if (layer === undefined) return;

        if (currentShape.id !== restoreShape.id) {
            layer.removeShape(currentShape, { sync: SyncMode.FULL_SYNC, recalculate: false, dropShapeId: false });
            this.shape = restoreShape;
        }

        restoreShape.refPoint = snapshot.refPoint;
        restoreShape.angle = snapshot.angle;
        if (restoreShape instanceof Circle && snapshot.radius !== undefined) {
            restoreShape.r = snapshot.radius;
        } else if (restoreShape instanceof Rect && snapshot.width !== undefined && snapshot.height !== undefined) {
            restoreShape.w = snapshot.width;
            restoreShape.h = snapshot.height;
            restoreShape.center = snapshot.center;
        } else if (restoreShape instanceof Polygon && snapshot.vertices !== undefined) {
            restoreShape.vertices = snapshot.vertices;
        }

        restoreShape.options.spellArea = { ...snapshot.spellArea };
        propertiesSystem.setFillColour(restoreShape.id, snapshot.fillColour, NO_SYNC);
        propertiesSystem.setStrokeColour(restoreShape.id, snapshot.strokeColour[0]!, NO_SYNC);
        propertiesSystem.setIsInvisible(restoreShape.id, snapshot.isInvisible, NO_SYNC);
        this.state.selectedSpellShape = snapshot.spellArea.shape;
        this.state.size = snapshot.spellArea.size;
        this.state.colour = snapshot.spellArea.colour;
        this.state.showPublic = snapshot.spellArea.showPublic;
        this.state.oddHexOrientation = snapshot.spellArea.oddHexOrientation;

        if (currentShape.id !== restoreShape.id) {
            layer.addShape(restoreShape, SyncMode.FULL_SYNC, InvalidationMode.NORMAL);
            for (const replacedShape of this.replacedShapes) {
                if (replacedShape.id !== restoreShape.id) dropId(replacedShape.id);
            }
            dropId(currentShape.id);
            selectedSystem.set(restoreShape.id);
        } else {
            restoreShape.layer?.invalidate(true);
            if (snapshot.spellArea.showPublic) {
                sendShapePositionUpdate([restoreShape], false);
                sendShapeSizeUpdate({ shape: restoreShape, temporary: false });
            }
        }
    }

    async onContextMenu(): Promise<boolean> {
        await this.close({ dropShapeId: true, deselectTool: true });
        return false;
    }

    close(options: { dropShapeId: boolean; deselectTool: boolean }): Promise<void> {
        this.stopTargetTracking();
        if (this.shape !== undefined) {
            const layer = floorState.currentLayer.value;
            if (layer === undefined) return Promise.resolve();

            if (this.state.isEditing) {
                if (options.dropShapeId) {
                    this.restoreEditSnapshot();
                } else {
                    propertiesSystem.setIsInvisible(this.shape.id, !this.state.showPublic, NO_SYNC);
                    layer.removeShape(this.shape, {
                        sync: SyncMode.FULL_SYNC,
                        recalculate: false,
                        dropShapeId: false,
                    });
                    layer.addShape(this.shape, SyncMode.FULL_SYNC, InvalidationMode.NORMAL);
                    for (const replacedShape of this.replacedShapes) dropId(replacedShape.id);
                }
            } else {
                layer.removeShape(this.shape, {
                    sync: this.state.showPublic ? SyncMode.TEMP_SYNC : SyncMode.NO_SYNC,
                    recalculate: false,
                    dropShapeId: options.dropShapeId,
                });

                if (!options.dropShapeId) {
                    propertiesSystem.setIsInvisible(this.shape.id, !this.state.showPublic, NO_SYNC);
                    layer.addShape(this.shape, SyncMode.FULL_SYNC, InvalidationMode.NORMAL);
                }
            }
            this.shape = undefined;
        }

        this.stopAimGuide();
        this.dragging = false;
        this.state.isEditing = false;
        this.editSnapshot = undefined;
        this.replacedShapes = [];
        this.appliedSize = 0;
        if (options.deselectTool) activateTool(ToolName.Select);
        return Promise.resolve();
    }
}

export const spellTool = new SpellTool();
