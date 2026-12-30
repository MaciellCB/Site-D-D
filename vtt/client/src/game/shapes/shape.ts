import clamp from "lodash/clamp";

import { g2l, g2lx, g2ly, g2lz, getUnitDistance } from "../../core/conversions";
import { addP, cloneP, equalsP, subtractP, toArrayP, toGP, Vector } from "../../core/geometry";
import type { GlobalPoint } from "../../core/geometry";
import {
    GridType,
    getCellCountFromHeight,
    getCellCountFromWidth,
    snapPointToGrid,
    snapShapeToGrid,
} from "../../core/grid";
import type { GlobalId, LocalId } from "../../core/id";
import { rotateAroundPoint } from "../../core/math";
import { mostReadable } from "../../core/utils";
import { calculateDelta } from "../drag";
import { generateLocalId, dropId, getGlobalId } from "../id";
import type { ILayer } from "../interfaces/layer";
import type { IShape, ShapeSize } from "../interfaces/shape";
import { LayerName } from "../models/floor";
import type { Floor, FloorId } from "../models/floor";
import type { ShapeOptions } from "../models/shapes";
import { polygon2path } from "../rendering/basic";
import { renderingState } from "../rendering/state";
import { accessSystem } from "../systems/access";
import { auraSystem } from "../systems/auras";
import type { CharacterId } from "../systems/characters/models";
import { floorSystem } from "../systems/floors";
import { floorState } from "../systems/floors/state";
import { gameState } from "../systems/game/state";
import { groupSystem } from "../systems/groups";
import { initiativeState } from "../systems/initiative/state";
import { propertiesSystem } from "../systems/properties";
import { getProperties } from "../systems/properties/state";
import type { ShapeProperties } from "../systems/properties/types";
import { VisionBlock } from "../systems/properties/types";
import { locationSettingsState } from "../systems/settings/location/state";
import { REACTION_GLYPHS } from "../systems/speaking/logic";
import {
    reactionTracker,
    speakingAnimationEnabled,
    speakingSettings,
    speakingTracker,
} from "../systems/speaking/state";
import { conditionFx, conditionIdsFromLabels, fallenVisual, type ConditionFx } from "../systems/tokenFx/logic";
import {
    fallenTracker,
    hpFxTracker,
    publicHealthState,
    tokenFxAnimationEnabled,
    tokenFxSettings,
    turnFxTracker,
} from "../systems/tokenFx/state";
import { trackerSystem } from "../systems/trackers";
import type { BehindPatch } from "../vision/state";
import { TriangulationTarget, visionState } from "../vision/state";
import { computeVisibility } from "../vision/te";

import type { CompactShapeCore, CompactSubShapeCore } from "./transformations";
import type { DepShape, SHAPE_TYPE } from "./types";
import { BoundingRect } from "./variants/simple/boundingRect";

const DND_CONDITION_MARKS: Record<string, string> = {
    blinded: "CE",
    charmed: "EF",
    deafened: "SU",
    frightened: "AM",
    grappled: "AG",
    incapacitated: "IN",
    invisible: "IV",
    paralyzed: "PA",
    petrified: "PE",
    poisoned: "EV",
    prone: "CA",
    restrained: "IM",
    stunned: "AT",
    unconscious: "IC",
    exhaustion: "EX",
    concentrating: "CO",
};

export abstract class Shape implements IShape {
    // Used to create class instance from server shape data
    abstract readonly type: SHAPE_TYPE;
    readonly id: LocalId;

    character: CharacterId | undefined;

    _dependentShapes: DepShape[] = [];

    get dependentShapes(): readonly DepShape[] {
        return this._dependentShapes;
    }

    // The layer the shape is currently on
    floorId: FloorId | undefined;
    layerName: LayerName | undefined;

    // A reference point regarding that specific shape's structure
    protected _refPoint: GlobalPoint;
    protected _angle = 0;
    protected _center!: GlobalPoint;

    private _pointsInvalid = false;
    protected _points: [number, number][] = [];
    protected _shadowPoints: [number, number][] | undefined = undefined;
    abstract updatePoints(): void;

    // This is a (delayed) cached version of the points of the shape
    // the points are globally positioned and ROTATED so that less calculations have to be done during a draw call
    get points(): [number, number][] {
        if (this._pointsInvalid) {
            this.updatePoints();
            this._pointsInvalid = false;
        }
        return this._points;
    }

    get shadowPoints(): [number, number][] {
        return this._shadowPoints ?? this._points;
    }

    abstract contains(point: GlobalPoint, nearbyThreshold?: number): boolean;

    abstract resize(resizePoint: number, point: GlobalPoint, retainAspectRatio: boolean): number;

    strokeWidth: number;

    // Draw mode to use
    globalCompositeOperation: GlobalCompositeOperation = "source-over";

    showHighlight = false;

    // When set to true this shape should not use g2lz converting logic for its sizing
    // This is used for things like the ruler, which should always have the same size irregardles of zoom state
    ignoreZoomSize = false;

    // Explicitly prevent any sync to the server
    preventSync = false;

    // Decides whether its points can be snapped to
    isSnappable = true;

    // Additional options for specialized uses
    options: Partial<ShapeOptions> = {};

    // All of the below is used for light&vision
    // This is all to avoid recalculating the vision polygon every frame
    private floorIteration = -1;
    private visionIteration = -1;
    _visionPolygon: [number, number][] | undefined = undefined;
    private _visionPath: Path2D | undefined = undefined;
    _visionBbox: BoundingRect | undefined = undefined;
    // This part keeps track of shapes that are blocking light that fall along the vision polygon path but use the "behind" vision mode
    // These shapes can be partially shown, but to do that we need to track some data.
    // In particular we keep track of the vision polygon inside the shape from a given entrance pair.
    // Multiple entrance pairs can exist and we cannot merge them as that can give wrong results.
    // (see the fowLighting and fowVision rendering code for more details)
    _behindPatches: Map<LocalId, BehindPatch[]> = new Map();

    _parentId?: LocalId;

    constructor(
        refPoint: GlobalPoint,
        options?: {
            id?: LocalId;
            uuid?: GlobalId;
            strokeWidth?: number;
            isSnappable?: boolean;
            parentId?: LocalId;
        },
        properties?: Partial<ShapeProperties>,
    ) {
        this._refPoint = refPoint;
        this.id = options?.id ?? generateLocalId(this, options?.uuid);
        this.strokeWidth = options?.strokeWidth ?? 5;
        this.isSnappable = options?.isSnappable ?? true;
        this._parentId = options?.parentId;

        // properties system is the only system that requires knowledge about all shapes
        // (it basically does not properly handle interactions with shapes it doesn't know about)
        propertiesSystem.import(this.id, properties ?? {}, "load");
    }

    abstract __center(): GlobalPoint;
    get center(): GlobalPoint {
        return this._center;
    }
    set center(centerPoint: GlobalPoint) {
        this._center = centerPoint;
        this._visionPolygon = undefined;
    }

    get parentId(): LocalId | undefined {
        return this._parentId;
    }
    set parentId(pId: LocalId) {
        this._parentId = pId;
    }

    // Informs whether `points` forms a close loop
    abstract get isClosed(): boolean;

    /**
     * Returns true if this shape should trigger a vision recalculation when it moves or otherwise mutates.
     * This is the case when it is a token, has an aura that is a vision source or if it blocks vision.
     */
    get triggersVisionRecalc(): boolean {
        const props = getProperties(this.id)!;
        return props.blocksMovement || auraSystem.getAll(this.id).some((a) => a.visionSource);
    }

    resetVisionIteration(): void {
        this.visionIteration = -1;
    }

    // todo: Currently Aura changes do not trigger this, investigate if we want to do the extra effort
    private recalcVisionBbox(): void {
        if (this._visionPolygon === undefined || this._visionPolygon.length === 0) {
            this._visionBbox = undefined;
            return;
        }

        let x = this._visionPolygon[0]![0];
        let y = this._visionPolygon[0]![1];
        let leftX = x;
        let rightX = x;
        let topY = y;
        let botY = y;
        for (const point of this._visionPolygon) {
            x = point[0];
            y = point[1];
            if (leftX > x) leftX = x;
            else if (rightX < x) rightX = x;
            if (topY > y) topY = y;
            else if (botY < y) botY = y;
        }
        this._visionBbox = new BoundingRect(toGP(leftX, topY), rightX - leftX, botY - topY).intersect(
            this.getAuraAABB({ onlyVisionSources: true }),
        );
    }

    get visionPolygon(): Path2D {
        if (this.floorId === undefined) return new Path2D();

        const floorIteration = floorState.readonly.iteration;
        const visionIteration = visionState.getVisionIteration(this.floorId);
        const visionAltered = visionIteration !== this.visionIteration;
        if (this._visionPolygon === undefined || visionAltered) {
            const { behindPatches, visibility } = computeVisibility(
                this.center,
                TriangulationTarget.VISION,
                this.floorId,
                false,
            );
            this._visionPolygon = visibility;
            this.visionIteration = visionIteration;
            this._behindPatches = behindPatches;
            this.recalcVisionBbox();
        }
        if (this._visionPath === undefined || floorIteration !== this.floorIteration || visionAltered) {
            this._visionPath = polygon2path(this._visionPolygon);
            this.floorIteration = floorIteration;
        }
        return this._visionPath;
    }

    onLayerAdd(): void {}

    // POSITION

    get floor(): Floor | undefined {
        if (this.floorId === undefined) return undefined;
        return floorSystem.getFloor({ id: this.floorId });
    }

    get layer(): ILayer | undefined {
        const floor = this.floor;
        if (floor === undefined || this.layerName === undefined) return undefined;
        return floorSystem.getLayer(floor, this.layerName);
    }

    get refPoint(): GlobalPoint {
        return cloneP(this._refPoint);
    }

    set refPoint(point: GlobalPoint) {
        this._refPoint = point;
        this._center = this.__center();
        this.resetVisionIteration();
        this.invalidatePoints();

        // Update off-screen token directions
        if (accessSystem.hasAccessTo(this.id, "vision")) {
            const floor = this.floor;
            if (floor !== undefined) floorSystem.getLayer(floor, LayerName.Draw)?.invalidate(true);
        }
    }

    get angle(): number {
        return this._angle;
    }

    set angle(angle: number) {
        this._angle = angle;
        this.invalidatePoints();
    }

    setLayer(floor: FloorId, layer: LayerName): void {
        for (const { shape } of this._dependentShapes) {
            shape.setLayer(floor, layer);
        }
        if (this.floorId !== undefined && this.layerName !== undefined) {
            this.layer?.exitLayer(this);
        }
        this.floorId = floor;
        this.layerName = layer;
        this.layer?.enterLayer(this);
    }

    getPositionRepresentation(): { angle: number; points: [number, number][] } {
        return { angle: this.angle, points: [toArrayP(this.refPoint)] };
    }

    setPositionRepresentation(position: { angle: number; points: [number, number][] }): void {
        if (position.points.length === 0) return;

        this._refPoint = toGP(position.points[0]!);
        this._center = this.__center();
        this.angle = position.angle;
        this.resetVisionIteration();
        this.updateShapeVision(false, false);

        if (auraSystem.getAll(this.id).some((a) => a.floodLight)) {
            visionState.recalculateVision(this.floorId!);
        }

        // Update off-screen token directions
        if (accessSystem.hasAccessTo(this.id, "vision")) {
            const floor = this.floor;
            if (floor !== undefined) floorSystem.getLayer(floor, LayerName.Draw)?.invalidate(true);
        }
    }

    invalidate(skipLightUpdate: boolean): void {
        if (this.layerName !== undefined) this.layer!.invalidate(skipLightUpdate);
    }

    invalidatePoints(): void {
        this._pointsInvalid = true;
        this.layer?.updateSectors(this.id, this.getAuraAABB());
    }

    rotateAround(point: GlobalPoint, angle: number): void {
        const center = this.center;
        if (!equalsP(point, center)) this.center = rotateAroundPoint(center, point, angle);
        this.angle += angle;
    }

    rotateAroundAbsolute(point: GlobalPoint, angle: number): void {
        this.rotateAround(point, angle - this.angle);
    }

    getPointIndex(p: GlobalPoint, delta = 0): number {
        for (const [idx, point] of this.points.entries()) {
            if (Math.abs(p.x - point[0]) <= delta && Math.abs(p.y - point[1]) <= delta) return idx;
        }
        return -1;
    }

    getPointOrientation(i: number): Vector {
        const points = this.points; // this is an expensive function
        const prev = toGP(points[(points.length + i - 1) % points.length]!);
        const point = toGP(points[i]!);
        const next = toGP(points[(i + 1) % points.length]!);
        const vec = subtractP(next, prev);
        const mid = addP(prev, vec.multiply(0.5));
        return subtractP(point, mid).normalize();
    }

    getSize(gridType: GridType): ShapeSize {
        const props = getProperties(this.id)!;
        if (props.size.x !== 0) return props.size;

        const bbox = this.getAABB();
        const x = getCellCountFromWidth(bbox.w, gridType);
        const y = getCellCountFromHeight(bbox.h, gridType);
        const cutoff = gridType === GridType.Square ? 0.25 : 0.125;
        const customRound = (n: number): number => (n % 1 >= cutoff ? Math.ceil(n) : Math.floor(n));
        return { x: Math.max(1, customRound(x)), y: Math.max(1, customRound(y)) };
    }

    snapToGrid(): void {
        const props = getProperties(this.id)!;
        const gridType = locationSettingsState.raw.gridType.value;
        const size = this.getSize(gridType);
        const newCenter = snapShapeToGrid(this.center, gridType, size, props.oddHexOrientation);
        if (this.layerName === LayerName.Tokens) {
            const snapDelta = subtractP(newCenter, this.center);
            const cappedDelta = calculateDelta(snapDelta, this, true);
            this.center = addP(this.center, cappedDelta);
        } else {
            this.center = newCenter;
        }

        this.invalidate(false);
    }

    resizeToGrid(resizePoint: number, retainAspectRatio: boolean): void {
        if (resizePoint < 0) return;

        const gridType = locationSettingsState.raw.gridType.value;
        const [targetPoint] = snapPointToGrid(toGP(this.points[resizePoint]!), gridType, {
            snapDistance: Number.MAX_VALUE,
        });
        this.resize(resizePoint, targetPoint, retainAspectRatio);
    }

    // DRAWING

    /**
     * Draw the shape on the canvas.
     * This base implementation sets the transform and rotation of the canvas context.
     *
     * @param ctx
     * @param lightRevealRender
     *  This is only used for special edge cases in the light/vision calculation.
     *  If set, all fillStyle related code should be ignored,
     *  and all stroke related operations completely skipped.
     *  only the essentials to draw the contour of the shape should be drawn.
     * @param customScale
     *  This is currently only used by Asset shapes to draw them at a custom scale.
     */
    /**
     * Deslocamento visual do "pulando ao falar", em pixels de tela.
     * So desenho: centro, pontos, selecao, regua, area, nevoa e colisao
     * continuam na posicao real. Fora do falando, e exatamente zero.
     */
    protected speakingOffsetPx(): number {
        const globalId = getGlobalId(this.id);
        if (globalId === undefined) return 0;
        const now = performance.now();
        if (!speakingTracker.present(globalId, now)) return 0;
        const tokenHeightPx = g2lz(this.getBoundingBox().h);
        return speakingTracker.offsetPx(
            globalId,
            now,
            tokenHeightPx,
            speakingSettings.intensity,
            speakingAnimationEnabled(),
        );
    }

    protected speakingEnvelope(): number {
        const globalId = getGlobalId(this.id);
        if (globalId === undefined) return 0;
        return speakingTracker.envelope(globalId, performance.now());
    }

    /** Efeito de condicao no corpo, ou tudo desligado pelo interruptor. */
    protected bodyConditionFx(): ConditionFx {
        if (!tokenFxSettings.conditionFx) {
            return {
                fallen: false,
                concentrating: false,
                invisible: false,
                poisoned: false,
                frozen: false,
                frightened: false,
                blinded: false,
            };
        }
        // Ficha vinculada manda pelos ids; token sem ficha, pelos
        // indicadores sincronizados com o rotulo da condicao.
        const fromTrackers = conditionIdsFromLabels(trackerSystem.getAll(this.id).map((t) => t.name));
        return conditionFx([...(this.options.dndchanConditions ?? []), ...fromTrackers]);
    }

    hasAnimatedConditionFx(): boolean {
        const fx = this.bodyConditionFx();
        return fx.frightened || fx.concentrating;
    }

    /** Caido por vida zerada ou por condicao (caido, inconsciente). */
    protected isFallen(): boolean {
        return publicHealthState(this.options).band === "down" || this.bodyConditionFx().fallen;
    }

    /**
     * Angulo do tombado, so da imagem: nome, barra e icones de
     * condicao nao giram. Estilo so cinza ou so icone nao gira.
     */
    protected fallenAngle(): number {
        const globalId = getGlobalId(this.id);
        if (globalId === undefined) return 0;
        const style = publicHealthState(this.options).fallenStyle;
        const rotate = fallenVisual(style).rotate && this.isFallen();
        return fallenTracker.angle(globalId, rotate, performance.now(), tokenFxAnimationEnabled());
    }

    /**
     * Filtro da imagem do token: cinza do caido, reserva visual do
     * limiar sem imagem escolhida (dessaturar e tom avermelhado
     * discreto), dessaturacao leve do grave e tom esverdeado do
     * envenenado. So a imagem filtra, nunca nome ou barra.
     */
    protected tokenImageFilter(): string {
        const health = publicHealthState(this.options);
        const fx = this.bodyConditionFx();
        const parts: string[] = [];
        if (this.isFallen() && fallenVisual(health.fallenStyle).gray) {
            parts.push("grayscale(1) brightness(0.92)");
        } else if (health.fallback) {
            parts.push("saturate(0.5) sepia(0.45) hue-rotate(-15deg) brightness(0.94)");
        } else if (health.desaturate) {
            parts.push("saturate(0.55)");
        }
        if (fx.poisoned) parts.push("sepia(0.35) hue-rotate(55deg) saturate(1.1)");
        return parts.join(" ");
    }

    /**
     * Deslocamento visual total em pixels de tela: pulo ao falar,
     * tremida do dano, pulinho da vez e tremor do amedrontado.
     * Paralisado ou atordoado fica parado, sem pulo nenhum. So
     * desenho: posicao real, selecao e colisao nao mudam.
     */
    protected visualOffsetPx(): { x: number; y: number } {
        const globalId = getGlobalId(this.id);
        if (globalId === undefined) return { x: 0, y: 0 };
        const fx = this.bodyConditionFx();
        if (fx.frozen) return { x: 0, y: 0 };
        const now = performance.now();
        const animate = tokenFxAnimationEnabled();
        let x = 0;
        let y = this.speakingOffsetPx();
        if (tokenFxSettings.hpFx) {
            for (const view of hpFxTracker.views(globalId, now, animate)) x += view.shakePx;
        }
        const turn = turnFxTracker.view(globalId, now, animate);
        if (turn !== undefined) y += turn.hopPx;
        if (fx.frightened && animate) {
            x += Math.sin(now / 45) * 1.6;
            y += Math.cos(now / 60) * 0.8;
        }
        return { x, y };
    }

    draw(
        ctx: CanvasRenderingContext2D,
        lightRevealRender: boolean,
        customScale?: { center: GlobalPoint; width: number; height: number },
    ): void {
        if (!lightRevealRender) {
            if (this.globalCompositeOperation !== undefined)
                ctx.globalCompositeOperation = this.globalCompositeOperation;
            else ctx.globalCompositeOperation = "source-over";
        }

        const center = g2l(customScale?.center ?? this.center);
        const pixelRatio = renderingState.pixelRatio.value;
        // O pulo entra so aqui, na transformacao do desenho. Miniatura de
        // token fora da tela (customScale) e render de luz nao pulam.
        const offset = lightRevealRender || customScale !== undefined ? { x: 0, y: 0 } : this.visualOffsetPx();

        ctx.setTransform(
            pixelRatio,
            0,
            0,
            pixelRatio,
            (center.x + offset.x) * pixelRatio,
            (center.y + offset.y) * pixelRatio,
        );
        ctx.rotate(this.angle);
    }

    /**
     * This should be called after the shape has been drawn.
     * This base implementation resets the transform and rotation of the canvas context and
     * draws a couple of basic things all shapes can have (badges/bbox/trackers/...)
     *
     * @param ctx
     * @param lightRevealRender - see `draw`, only the transform should be reset if this is true
     */
    drawPost(ctx: CanvasRenderingContext2D, lightRevealRender: boolean): void {
        const pixelRatio = renderingState.pixelRatio.value;
        ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

        if (lightRevealRender) return;

        const props = getProperties(this.id);
        if (props === undefined) return console.error("Missing props");

        // Marcas, barras e selo acompanham o deslocamento visual do
        // token, sem espelhar nem girar junto com a imagem.
        const visualOffset = this.visualOffsetPx();
        const speakingDy = visualOffset.y;
        const speakingDx = visualOffset.x;

        let bbox: BoundingRect | undefined;
        const conditions =
            this.options.dndchanConditions?.filter((condition) => condition in DND_CONDITION_MARKS) ?? [];
        if (conditions.length > 0) {
            bbox = this.getBoundingBox();
            const topLeft = g2l(bbox.topLeft);
            topLeft.x += speakingDx;
            topLeft.y += speakingDy;
            const markHeight = Math.max(12, Math.min(20, g2lz(Math.min(bbox.w, bbox.h) * 0.22)));
            const markGap = 2;
            const visibleConditions = conditions.slice(0, 3);

            ctx.font = `bold ${Math.max(7, Math.min(11, markHeight * 0.55))}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            // Exaustao mostra o nivel na marca: EX2, EX3 e assim por diante.
            const exhaustionLevel = this.options.dndchanExhaustionLevel;
            const markText = (condition: string): string =>
                condition === "exhaustion" && typeof exhaustionLevel === "number" && exhaustionLevel > 0
                    ? `EX${Math.min(6, Math.trunc(exhaustionLevel))}`
                    : DND_CONDITION_MARKS[condition]!;
            let markX = topLeft.x;
            visibleConditions.forEach((condition) => {
                const text = markText(condition);
                const markWidth = text.length > 2 ? markHeight * 1.45 : markHeight;
                ctx.fillStyle = "rgba(25, 16, 31, 0.9)";
                ctx.strokeStyle = "#d6a5e8";
                ctx.lineWidth = 1;
                ctx.fillRect(markX, topLeft.y, markWidth, markHeight);
                ctx.strokeRect(markX, topLeft.y, markWidth, markHeight);
                ctx.fillStyle = "#f4e4ff";
                ctx.fillText(text, markX + markWidth / 2, topLeft.y + markHeight / 2);
                markX += markWidth + markGap;
            });

            if (conditions.length > visibleConditions.length) {
                const x = markX;
                ctx.fillStyle = "rgba(25, 16, 31, 0.9)";
                ctx.strokeStyle = "#d6a5e8";
                ctx.fillRect(x, topLeft.y, markHeight, markHeight);
                ctx.strokeRect(x, topLeft.y, markHeight, markHeight);
                ctx.fillStyle = "#f4e4ff";
                ctx.fillText(
                    `+${conditions.length - visibleConditions.length}`,
                    x + markHeight / 2,
                    topLeft.y + markHeight / 2,
                );
            }
        }
        if (initiativeState.raw.isActive) {
            const actor = initiativeState.raw.locationData[initiativeState.raw.turnCounter];
            const dmView = gameState.raw.isDm && !gameState.raw.isFakePlayer;
            if (actor?.localId === this.id && (actor.isVisible || dmView)) {
                if (bbox === undefined) bbox = this.getBoundingBox();
                const center = g2l(bbox.center);
                center.x += speakingDx;
                center.y += speakingDy;
                const radius = Math.max(g2lz(bbox.w), g2lz(bbox.h)) / 2 + 7;
                ctx.beginPath();
                ctx.arc(center.x, center.y, radius, 0, 2 * Math.PI);
                ctx.strokeStyle = "rgba(196, 181, 253, 0.95)";
                ctx.lineWidth = 3;
                ctx.stroke();
                ctx.beginPath();
                ctx.arc(center.x, center.y, radius + 4, 0, 2 * Math.PI);
                ctx.strokeStyle = "rgba(139, 92, 246, 0.45)";
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        }
        if (props.showBadge) {
            bbox = this.getBoundingBox();
            const location = g2l(bbox.botRight);
            location.x += speakingDx;
            location.y += speakingDy;
            const crossLength = g2lz(Math.min(bbox.w, bbox.h));
            const r = crossLength * 0.2;
            ctx.strokeStyle = "black";
            ctx.fillStyle = props.strokeColour[0]!;
            ctx.lineWidth = g2lz(2);
            ctx.beginPath();
            ctx.arc(location.x - r, location.y - r, r, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.fill();
            ctx.fillStyle = mostReadable(props.strokeColour[0]!);

            const badgeChars = groupSystem.getBadgeCharacters(this.id);
            const scalingFactor = 2.3 - 0.5 * badgeChars.length;
            ctx.font = `${scalingFactor * r}px bold Calibri, sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(badgeChars, location.x - r, location.y - r + g2lz(1));
        }
        if (this.showHighlight) {
            if (bbox === undefined) bbox = this.getBoundingBox();
            ctx.strokeStyle = "rgba(226, 232, 240, 0.9)";
            ctx.strokeRect(
                g2lx(bbox.topLeft.x) - 5 + speakingDx,
                g2ly(bbox.topLeft.y) - 5 + speakingDy,
                g2lz(bbox.w) + 10,
                g2lz(bbox.h) + 10,
            );
        }
        if (props.isDefeated) {
            if (bbox === undefined) bbox = this.getBoundingBox();
            const crossTL = g2l(bbox.topLeft);
            crossTL.x += speakingDx;
            crossTL.y += speakingDy;
            const crossBR = g2l(bbox.botRight);
            crossBR.x += speakingDx;
            crossBR.y += speakingDy;
            const crossLength = g2lz(Math.max(bbox.w, bbox.h));
            const r = crossLength * 0.2;
            ctx.strokeStyle = "red";
            ctx.fillStyle = props.strokeColour[0]!;
            ctx.lineWidth = r / 5;
            ctx.beginPath();
            ctx.moveTo(crossTL.x + r, crossTL.y + r);
            ctx.lineTo(crossBR.x - r, crossBR.y - r);
            ctx.moveTo(crossTL.x + r, crossBR.y - r);
            ctx.lineTo(crossBR.x - r, crossTL.y + r);
            ctx.stroke();
        }
        // Draw tracker bars
        let barOffset = 0;
        for (const tracker of trackerSystem.getAll(this.id)) {
            if (tracker.draw && (tracker.visible || accessSystem.hasAccessTo(this.id, "vision"))) {
                if (bbox === undefined) bbox = this.getBoundingBox();
                ctx.strokeStyle = "black";
                ctx.lineWidth = g2lz(0.5);
                const topLeft = g2l(bbox.topLeft);
                topLeft.x += speakingDx;
                topLeft.y += speakingDy;
                const botRight = g2l(bbox.botRight);
                botRight.x += speakingDx;
                const rectX = topLeft.x;
                const rectY = topLeft.y - g2lz(10 + barOffset);
                const rectWidth = botRight.x - topLeft.x; // - g2lz(10);
                const rectHeight = g2lz(5);
                const maxVal = tracker.maxvalue;
                const curVal = clamp(tracker.value, 0, tracker.maxvalue);
                ctx.beginPath();
                ctx.fillStyle = tracker.secondaryColor;
                ctx.fillRect(rectX, rectY, rectWidth, rectHeight);
                ctx.fillStyle = tracker.primaryColor;
                ctx.fillRect(rectX, rectY, rectWidth * (curVal / maxVal), rectHeight);
                ctx.rect(rectX, rectY, rectWidth, rectHeight);
                ctx.stroke();
                barOffset += 10;
            }
        }
        // Anel discreto de falando, com o nome em destaque quando o nome
        // ja e visivel. Fica mesmo com o pulo desligado ou movimento
        // reduzido: nesses casos so o anel aparece, sem subir e descer.
        const envelope = this.speakingEnvelope();
        if (envelope > 0) {
            if (bbox === undefined) bbox = this.getBoundingBox();
            const center = g2l(bbox.center);
            center.x += speakingDx;
            center.y += speakingDy;
            const radiusX = g2lz(bbox.w) / 2 + 5;
            const radiusY = g2lz(bbox.h) / 2 + 5;
            ctx.beginPath();
            ctx.ellipse(center.x, center.y, radiusX, radiusY, 0, 0, 2 * Math.PI);
            ctx.strokeStyle = `rgba(74, 222, 128, ${0.28 * envelope})`;
            ctx.lineWidth = 7;
            ctx.stroke();
            ctx.beginPath();
            ctx.ellipse(center.x, center.y, radiusX, radiusY, 0, 0, 2 * Math.PI);
            ctx.strokeStyle = `rgba(74, 222, 128, ${0.9 * envelope})`;
            ctx.lineWidth = 3;
            ctx.stroke();

            if (props.nameVisible && props.name) {
                ctx.font = "bold 12px sans-serif";
                const textWidth = ctx.measureText(props.name).width;
                const pillW = textWidth + 16;
                const pillH = 20;
                const pillX = center.x - pillW / 2;
                const pillY = g2ly(bbox.topLeft.y) + speakingDy - pillH - 8 - g2lz(barOffset);
                ctx.beginPath();
                ctx.roundRect(pillX, pillY, pillW, pillH, 10);
                ctx.fillStyle = `rgba(18, 32, 22, ${0.88 * envelope})`;
                ctx.fill();
                ctx.strokeStyle = `rgba(74, 222, 128, ${0.8 * envelope})`;
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.fillStyle = `rgba(240, 253, 244, ${envelope})`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(props.name, center.x, pillY + pillH / 2 + 0.5);
            }
        }
        // Efeitos visuais do token: condicao no corpo, dano e cura,
        // vez na iniciativa e reacao grande. Tudo efemero e so desenho.
        const globalId = getGlobalId(this.id);
        const now = performance.now();
        const animate = tokenFxAnimationEnabled();
        const bodyFx = this.bodyConditionFx();
        const health = publicHealthState(this.options);
        const needsBox =
            bodyFx.concentrating ||
            bodyFx.blinded ||
            bodyFx.frozen ||
            (this.isFallen() && fallenVisual(health.fallenStyle).icon) ||
            (globalId !== undefined &&
                ((tokenFxSettings.hpFx && hpFxTracker.views(globalId, now, animate).length > 0) ||
                    turnFxTracker.view(globalId, now, animate) !== undefined ||
                    reactionTracker.get(globalId, now) !== undefined));
        if (needsBox && bbox === undefined) bbox = this.getBoundingBox();
        if (bbox !== undefined) {
            const center = g2l(bbox.center);
            center.x += speakingDx;
            center.y += speakingDy;
            const topY = g2ly(bbox.topLeft.y) + speakingDy;
            const botY = g2ly(bbox.botRight.y) + speakingDy;
            const radiusX = g2lz(bbox.w) / 2;
            const radiusY = g2lz(bbox.h) / 2;

            if (bodyFx.concentrating) {
                // Anel proprio pulsante, diferente do anel de falando.
                const pulse = animate ? 0.65 + 0.35 * Math.sin(now / 280) : 0.85;
                ctx.beginPath();
                ctx.ellipse(center.x, center.y, radiusX + 9, radiusY + 9, 0, 0, 2 * Math.PI);
                ctx.strokeStyle = `rgba(45, 212, 191, ${0.75 * pulse})`;
                ctx.lineWidth = 2.5;
                ctx.setLineDash([7, 5]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            if (bodyFx.blinded) {
                // Olhos fechados sobre o token.
                ctx.strokeStyle = "rgba(30, 20, 45, 0.9)";
                ctx.lineWidth = 2.5;
                ctx.lineCap = "round";
                for (const side of [-1, 1]) {
                    ctx.beginPath();
                    ctx.arc(center.x + side * 11, topY + 14, 7, Math.PI * 0.15, Math.PI * 0.85);
                    ctx.stroke();
                }
                ctx.lineCap = "butt";
            }
            if (bodyFx.frozen) {
                // Parado: floco simples no canto, imagem sem pulo.
                const fxX = center.x + radiusX - 4;
                const fxY = topY + 10;
                ctx.strokeStyle = "rgba(125, 211, 252, 0.95)";
                ctx.lineWidth = 2;
                ctx.lineCap = "round";
                for (let i = 0; i < 3; i++) {
                    const angle = (i * Math.PI) / 3;
                    ctx.beginPath();
                    ctx.moveTo(fxX - Math.cos(angle) * 7, fxY - Math.sin(angle) * 7);
                    ctx.lineTo(fxX + Math.cos(angle) * 7, fxY + Math.sin(angle) * 7);
                    ctx.stroke();
                }
                ctx.lineCap = "butt";
            }
            if (this.isFallen() && fallenVisual(health.fallenStyle).icon) {
                // Estilo so icone: caveirinha desenhada sobre o token.
                const r = 13;
                const cy = topY - r - 4 - g2lz(barOffset);
                ctx.beginPath();
                ctx.arc(center.x, cy, r, 0, 2 * Math.PI);
                ctx.fillStyle = "rgba(25, 16, 31, 0.92)";
                ctx.fill();
                ctx.strokeStyle = "rgba(226, 232, 240, 0.9)";
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.fillStyle = "#e2e8f0";
                ctx.beginPath();
                ctx.arc(center.x - 4.5, cy - 1, 2.6, 0, 2 * Math.PI);
                ctx.arc(center.x + 4.5, cy - 1, 2.6, 0, 2 * Math.PI);
                ctx.fill();
                ctx.fillRect(center.x - 4, cy + 5, 8, 2);
            }
            if (globalId !== undefined && tokenFxSettings.hpFx) {
                for (const view of hpFxTracker.views(globalId, now, animate)) {
                    const damage = view.delta < 0;
                    // Anel pulsando: vermelho no dano, verde na cura.
                    ctx.beginPath();
                    ctx.ellipse(
                        center.x,
                        center.y,
                        radiusX + 4 + (1 - view.pulse) * 10,
                        radiusY + 4 + (1 - view.pulse) * 10,
                        0,
                        0,
                        2 * Math.PI,
                    );
                    ctx.strokeStyle = damage
                        ? `rgba(239, 68, 68, ${0.85 * view.pulse})`
                        : `rgba(74, 222, 128, ${0.8 * view.pulse})`;
                    ctx.lineWidth = 3.5;
                    ctx.stroke();
                    if (!damage) {
                        // Brilho da cura subindo junto do numero.
                        ctx.beginPath();
                        ctx.ellipse(center.x, center.y, radiusX, radiusY, 0, 0, 2 * Math.PI);
                        ctx.fillStyle = `rgba(74, 222, 128, ${0.16 * view.pulse})`;
                        ctx.fill();
                    }
                    // Numero flutuante com a diferenca aplicada.
                    const label = damage ? `${view.delta}` : `+${view.delta}`;
                    ctx.font = "800 22px sans-serif";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    const labelY = topY - 16 - g2lz(barOffset) + view.risePx;
                    ctx.lineWidth = 4;
                    ctx.strokeStyle = `rgba(15, 8, 20, ${0.85 * view.alpha})`;
                    ctx.strokeText(label, center.x, labelY);
                    ctx.fillStyle = damage ? `rgba(248, 113, 113, ${view.alpha})` : `rgba(74, 222, 128, ${view.alpha})`;
                    ctx.fillText(label, center.x, labelY);
                }
            }
            if (globalId !== undefined) {
                const turn = turnFxTracker.view(globalId, now, animate);
                if (turn !== undefined) {
                    // Linha embaixo varrendo e sumindo, junto do anel
                    // de vez que ja existia. So na troca de vez.
                    const width = Math.max(24, g2lz(bbox.w));
                    const x0 = center.x - width / 2;
                    ctx.beginPath();
                    ctx.moveTo(x0, botY + 8);
                    ctx.lineTo(x0 + width * turn.sweep, botY + 8);
                    ctx.strokeStyle = `rgba(196, 181, 253, ${0.95 * turn.alpha})`;
                    ctx.lineWidth = 4;
                    ctx.lineCap = "round";
                    ctx.stroke();
                    ctx.lineCap = "butt";
                }
            }
            // Reacao grande sobre o token, some sozinha.
            const reaction = globalId === undefined ? undefined : reactionTracker.get(globalId, now);
            if (reaction !== undefined) {
                const r = 22 * reaction.scale;
                const cx = center.x;
                const cy = topY - r - 10 - g2lz(barOffset);
                ctx.beginPath();
                ctx.arc(cx, cy, r, 0, 2 * Math.PI);
                ctx.fillStyle = `rgba(255, 251, 235, ${0.96 * reaction.alpha})`;
                ctx.fill();
                ctx.strokeStyle = `rgba(217, 119, 6, ${0.95 * reaction.alpha})`;
                ctx.lineWidth = 2.5;
                ctx.stroke();
                drawReactionGlyph(ctx, reaction.kind, cx, cy, r, reaction.alpha);
            }
        }
        if (this._dependentShapes.length > 0) {
            if (bbox === undefined) bbox = this.getBoundingBox();
            for (const dep of this._dependentShapes) {
                dep.render(ctx, bbox, dep.shape);
            }
        }
    }

    drawSelection(ctx: CanvasRenderingContext2D, drawShapeGeometry = true): void {
        const layer = this.layer;
        if (layer === undefined) return;

        const ogOp = layer.ctx.globalCompositeOperation;
        if (ogOp !== "source-over") layer.ctx.globalCompositeOperation = "source-over";
        const bb = this.getSelectionBounds();
        ctx.beginPath();
        ctx.moveTo(g2lx(bb.points[0]![0]), g2ly(bb.points[0]![1]));
        for (let i = 1; i <= bb.points.length; i++) {
            const vertex = bb.points[i % bb.points.length]!;
            ctx.lineTo(g2lx(vertex[0]), g2ly(vertex[1]));
        }
        ctx.stroke();

        if (!drawShapeGeometry) {
            if (ogOp !== "source-over") layer.ctx.globalCompositeOperation = ogOp;
            return;
        }

        const points = this.points;
        if (points.length === 0) {
            if (ogOp !== "source-over") layer.ctx.globalCompositeOperation = ogOp;
            return;
        }

        // Draw vertices
        for (const p of points) {
            ctx.beginPath();
            ctx.arc(g2lx(p[0]), g2ly(p[1]), 3, 0, 2 * Math.PI);
            ctx.fill();
        }

        // Draw edges
        ctx.beginPath();
        ctx.moveTo(g2lx(points[0]![0]), g2ly(points[0]![1]));
        const j = this.isClosed ? 0 : 1;
        for (let i = 1; i <= points.length - j; i++) {
            const vertex = points[i % points.length]!;
            ctx.lineTo(g2lx(vertex[0]), g2ly(vertex[1]));
        }
        ctx.stroke();

        if (ogOp !== "source-over") layer.ctx.globalCompositeOperation = ogOp;
    }

    // VISION

    updateShapeVision(alteredMovement: boolean, alteredVision: boolean): void {
        const props = getProperties(this.id)!;
        if (props.blocksVision !== VisionBlock.No && !alteredVision) {
            visionState.deleteFromTriangulation({
                target: TriangulationTarget.VISION,
                shape: this.id,
            });
            visionState.addToTriangulation({ target: TriangulationTarget.VISION, shape: this.id });
            if (this.floorId !== undefined) visionState.recalculateVision(this.floorId);
        }
        this.invalidate(true);
        floorSystem.invalidateLightAllFloors();
        if (props.blocksMovement && !alteredMovement) {
            visionState.deleteFromTriangulation({
                target: TriangulationTarget.MOVEMENT,
                shape: this.id,
            });
            visionState.addToTriangulation({ target: TriangulationTarget.MOVEMENT, shape: this.id });
            if (this.floorId !== undefined) visionState.recalculateMovement(this.floorId);
        }
    }

    // BOUNDING BOX

    getAABB(delta = 0): BoundingRect {
        const points = this.points;
        if (points.length === 0) {
            return new BoundingRect(this.refPoint, 5, 5);
        }

        const firstPoint = points[0]!;
        let minx = firstPoint[0];
        let maxx = firstPoint[0];
        let miny = firstPoint[1];
        let maxy = firstPoint[1];
        for (const p of points.slice(1)) {
            if (p[0] < minx) minx = p[0];
            if (p[0] > maxx) maxx = p[0];
            if (p[1] < miny) miny = p[1];
            if (p[1] > maxy) maxy = p[1];
        }
        return new BoundingRect(toGP(minx - delta, miny - delta), maxx - minx + 2 * delta, maxy - miny + 2 * delta);
    }

    getAuraAABB(options?: { onlyVisionSources?: boolean }): BoundingRect {
        let aabb = this.getAABB();
        for (const aura of auraSystem.getAll(this.id)) {
            if ((options?.onlyVisionSources ?? false) && !aura.visionSource) continue;
            const range = getUnitDistance(aura.value + aura.dim);
            aabb = aabb.union(new BoundingRect(addP(this.refPoint, new Vector(-range, -range)), range * 2, range * 2));
        }
        return aabb;
    }

    getBoundingBox(delta = 0): BoundingRect {
        return this.getAABB(delta);
    }

    getSelectionBounds(): BoundingRect {
        return this.getBoundingBox();
    }

    // STATE
    abstract asCompact(): CompactSubShapeCore;

    fromCompact(core: CompactShapeCore, _subShape: CompactSubShapeCore): void {
        this.character = core.character ?? undefined;
        this.angle = core.angle;
        this.globalCompositeOperation = core.drawOperator;
        this.ignoreZoomSize = core.ignoreZoomSize;
        this.options = core.options;
    }

    // UTILITY

    visibleInCanvas(max: { w: number; h: number }, options: { includeAuras: boolean }): boolean {
        if (options.includeAuras) {
            for (const aura of auraSystem.getAll(this.id)) {
                if (aura.value > 0 || aura.dim > 0) {
                    const r = getUnitDistance(aura.value + aura.dim);
                    const center = this.center;
                    const auraArea = new BoundingRect(toGP(center.x - r, center.y - r), r * 2, r * 2);
                    if (auraArea.visibleInCanvas(max)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    // DEPENDENT SHAPES

    addDependentShape(dep: DepShape): void {
        if (this.floorId === undefined || this.layerName === undefined) return;

        dep.shape.setLayer(this.floorId, this.layerName);
        dep.shape.parentId = this.id;

        this._dependentShapes.push(dep);

        this.invalidate(true);
    }

    removeDependentShape(shapeId: LocalId, options: { dropShapeId: boolean }): void {
        this._dependentShapes = this._dependentShapes.filter((entry) => entry.shape.id !== shapeId);
        if (options.dropShapeId) dropId(shapeId);

        this.invalidate(true);
    }

    removeDependentShapes(options: { dropShapeId: boolean }): void {
        if (options.dropShapeId) {
            for (const { shape } of this.dependentShapes) {
                dropId(shape.id);
            }
        }
        this._dependentShapes = [];
        this.invalidate(true);
    }
}

/**
 * Simbolo da reacao desenhado no canvas, sem depender de emoji do
 * sistema: coracao, estrela, caveira e raiva sao vetores; exclama,
 * duvida, sono e risada sao texto simples.
 */
function drawReactionGlyph(
    ctx: CanvasRenderingContext2D,
    kind: keyof typeof REACTION_GLYPHS,
    cx: number,
    cy: number,
    r: number,
    alpha: number,
): void {
    const ink = kind === "heart" ? `rgba(220, 38, 38, ${alpha})` : `rgba(146, 64, 14, ${alpha})`;
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const u = r / 12;
    switch (kind) {
        case "heart":
            ctx.beginPath();
            ctx.moveTo(cx, cy + 7 * u);
            ctx.bezierCurveTo(cx - 9 * u, cy + 1 * u, cx - 7.5 * u, cy - 7 * u, cx - 3.5 * u, cy - 7 * u);
            ctx.bezierCurveTo(cx - 1.2 * u, cy - 7 * u, cx, cy - 5 * u, cx, cy - 3.4 * u);
            ctx.bezierCurveTo(cx, cy - 5 * u, cx + 1.2 * u, cy - 7 * u, cx + 3.5 * u, cy - 7 * u);
            ctx.bezierCurveTo(cx + 7.5 * u, cy - 7 * u, cx + 9 * u, cy + 1 * u, cx, cy + 7 * u);
            ctx.fill();
            break;
        case "star":
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
                const angle = (i * Math.PI) / 5 - Math.PI / 2;
                const radius = i % 2 === 0 ? 8.5 * u : 3.6 * u;
                const x = cx + Math.cos(angle) * radius;
                const y = cy + Math.sin(angle) * radius;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.fill();
            break;
        case "skull":
            ctx.beginPath();
            ctx.arc(cx, cy - 1.5 * u, 6.8 * u, Math.PI, 0);
            ctx.lineTo(cx + 6.8 * u, cy + 3 * u);
            ctx.lineTo(cx + 3.8 * u, cy + 3 * u);
            ctx.lineTo(cx + 3.8 * u, cy + 7 * u);
            ctx.lineTo(cx - 3.8 * u, cy + 7 * u);
            ctx.lineTo(cx - 3.8 * u, cy + 3 * u);
            ctx.lineTo(cx - 6.8 * u, cy + 3 * u);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = `rgba(255, 251, 235, ${alpha})`;
            ctx.beginPath();
            ctx.arc(cx - 3 * u, cy + 0.5 * u, 1.9 * u, 0, 2 * Math.PI);
            ctx.arc(cx + 3 * u, cy + 0.5 * u, 1.9 * u, 0, 2 * Math.PI);
            ctx.fill();
            break;
        case "anger":
            ctx.lineWidth = 2.4 * u;
            ctx.lineCap = "round";
            for (let i = 0; i < 4; i++) {
                const angle = (i * Math.PI) / 4;
                ctx.beginPath();
                ctx.moveTo(cx - Math.cos(angle) * 7.5 * u, cy - Math.sin(angle) * 7.5 * u);
                ctx.lineTo(cx - Math.cos(angle) * 2.2 * u, cy - Math.sin(angle) * 2.2 * u);
                ctx.moveTo(cx + Math.cos(angle) * 2.2 * u, cy + Math.sin(angle) * 2.2 * u);
                ctx.lineTo(cx + Math.cos(angle) * 7.5 * u, cy + Math.sin(angle) * 7.5 * u);
                ctx.stroke();
            }
            ctx.lineCap = "butt";
            break;
        default:
            ctx.font = `800 ${Math.round(kind === "sleep" || kind === "laugh" ? 13 * u : 17 * u)}px sans-serif`;
            ctx.fillText(REACTION_GLYPHS[kind], cx, cy + 0.5);
            break;
    }
}
