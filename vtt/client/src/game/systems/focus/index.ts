import { g2l } from "../../../core/conversions";
import { toGP } from "../../../core/geometry";
import type { GlobalPoint } from "../../../core/geometry";
import type { GlobalId, LocalId } from "../../../core/id";
import { registerSystem } from "../../../core/systems";
import type { System, SystemClearReason } from "../../../core/systems/models";
import { sendClientLocationOptions } from "../../api/emits/client";
import { getGlobalId, getLocalId, getShape } from "../../id";
import { LayerName } from "../../models/floor";
import { setCenterPosition } from "../../position";
import { panTool } from "../../tools/variants/pan";
import { floorSystem } from "../floors";
import { floorState } from "../floors/state";
import { gameState } from "../game/state";
import { positionSystem } from "../position";
import { positionState } from "../position/state";
import { locationSettingsState } from "../settings/location/state";
import { prefersReducedMotion } from "../speaking/state";

import { sendFocusPoint, sendSpeakerFocusSet } from "./emits";
import {
    FOCUS_POINT_TTL_MS,
    SpeakerFocusArbiter,
    canMoveCamera,
    glideDurationMs,
    glidePoint,
    withinDeadzone,
} from "./logic";
import type { FocusAck, FocusPointSetEvent } from "./models";
import { focusState } from "./state";

/**
 * Sistema do foco do mestre.
 *
 * Foco em quem fala: o estado falando ja existe (Discord ou teste do
 * mestre). Aqui ele passa pelo arbitro (sustentacao e intervalo
 * minimo) e so entao a camera desliza ate o token, se ele estiver
 * nesta cena e neste andar, se o jogador nao pausou o foco nesta
 * tela e se ele nao estiver arrastando o mapa. Arrastando, o foco
 * espera um pouco e so acontece se a pessoa ainda estiver falando.
 *
 * Ponto de foco do mestre: o mestre clica num ponto ou token, o
 * servidor confere a permissao e distribui para a cena. Todo mundo
 * desliza ate la no zoom atual (sem zoom brusco) e ve o anel
 * pulsando com escurecimento leve ao redor por poucos segundos.
 * Pausa local vale aqui tambem: a camera de quem pausou nao anda,
 * mas o anel aparece se o ponto estiver na tela dele. E a escolha
 * coerente com a pausa: ela protege a camera do jogador, nao esconde
 * o que o mestre esta mostrando. Nenhum token muda de posicao.
 *
 * Movimento reduzido: sem deslize, a camera salta direto e o anel
 * fica parado (o CSS cuida do anel).
 */

const TICK_MS = 120;
/** Foco esperando o fim do pan desiste depois disto. */
const PENDING_TTL_MS = 6000;

interface Glide {
    from: GlobalPoint;
    to: GlobalPoint;
    startedAt: number;
    durationMs: number;
}

class FocusSystem implements System {
    private arbiter = new SpeakerFocusArbiter();
    private tickTimer: ReturnType<typeof setInterval> | undefined;
    private spotlightTimer: ReturnType<typeof setTimeout> | undefined;
    private rafId = 0;
    private glide: Glide | null = null;
    private pendingSpeaker: { shape: GlobalId; expiresAt: number } | null = null;

    clear(reason: SystemClearReason): void {
        // Troca de cena: nada de foco fantasma da cena anterior. O
        // estado da sala e a pausa local sobrevivem a troca de cena.
        this.arbiter.clear();
        this.pendingSpeaker = null;
        this.cancelGlide();
        this.clearSpotlight();
        focusState.picking = false;
        this.stopTick();
        if (reason !== "partial-loading") {
            focusState.speakerFocusEnabled = false;
        }
    }

    drop(id: LocalId): void {
        const globalId = getGlobalId(id);
        if (globalId !== undefined) this.arbiter.drop(globalId);
        if (this.pendingSpeaker?.shape === globalId) this.pendingSpeaker = null;
    }

    /** Estado da sala chegou do servidor (entrada, reconexao ou troca). */
    setSpeakerFocusEnabled(enabled: boolean): void {
        focusState.speakerFocusEnabled = enabled;
        if (!enabled) {
            this.arbiter.clear();
            this.pendingSpeaker = null;
            this.stopTick();
        }
    }

    /** Mestre liga ou desliga para a sala. O servidor confirma por evento. */
    async toggleSpeakerFocus(): Promise<FocusAck> {
        const result = await sendSpeakerFocusSet({ enabled: !focusState.speakerFocusEnabled });
        if (result.ok && typeof result.enabled === "boolean") {
            this.setSpeakerFocusEnabled(result.enabled);
        }
        return result;
    }

    startPicking(): void {
        focusState.picking = true;
    }

    cancelPicking(): void {
        focusState.picking = false;
    }

    /** Mestre clicou o ponto. O servidor confere permissao e spam. */
    async sendPoint(point: GlobalPoint, floor: string | null): Promise<FocusAck> {
        focusState.picking = false;
        return sendFocusPoint({ x: point.x, y: point.y, floor });
    }

    /** Estado falando chegou. So entra na disputa token desta cena e andar. */
    onSpeaking(shape: GlobalId, speaking: boolean, ttlMs: number): void {
        if (!focusState.speakerFocusEnabled) return;
        if (speaking && !this.shapeInCurrentView(shape)) {
            // Sem mapeamento nao ha evento. Token em outra cena ou
            // outro andar: nao move a camera de ninguem para lugar
            // errado, nem troca de andar atras de quem falou.
            return;
        }
        this.arbiter.setSpeaking(shape, speaking, performance.now(), ttlMs);
        if (!speaking && this.pendingSpeaker?.shape === shape) this.pendingSpeaker = null;
        this.ensureTick();
        this.tick();
    }

    /** Ponto de foco do mestre chegou para esta cena. */
    onFocusPoint(data: FocusPointSetEvent): void {
        if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
        if (data.locationId !== locationSettingsState.raw.activeLocation) return;

        const currentFloor = floorState.currentFloor.value;
        if (data.floor !== null && data.floor !== currentFloor?.name) {
            const target = floorState.raw.floors.find((floor) => floor.name === data.floor);
            if (target === undefined) return;
            // Andar escondido nao se revela para jogador por foco.
            if (!target.playerVisible && !this.isEffectiveDm()) return;
            floorSystem.selectFloor({ name: target.name }, false);
        }

        const ttl = Number.isFinite(data.ttlMs) && (data.ttlMs ?? 0) > 0 ? data.ttlMs! : FOCUS_POINT_TTL_MS;
        const now = performance.now();
        focusState.spotlight = {
            x: data.x,
            y: data.y,
            floor: data.floor ?? floorState.currentFloor.value?.name ?? null,
            startedAt: now,
            expiresAt: now + ttl,
        };
        if (this.spotlightTimer !== undefined) clearTimeout(this.spotlightTimer);
        this.spotlightTimer = setTimeout(() => this.clearSpotlight(), ttl);

        // Ponto do mestre vence deslize de quem fala em andamento.
        this.pendingSpeaker = null;
        if (canMoveCamera({ localPaused: focusState.localPaused, panning: panTool.active.value })) {
            this.glideTo(toGP(data.x, data.y));
        }
        // Pausado ou arrastando o mapa: camera fica, anel aparece
        // onde estiver. Sem tentar de novo depois, o momento passou.
    }

    /** Usuario local pegou o mapa: qualquer deslize para na hora. */
    cancelGlideForUser(): void {
        this.cancelGlide();
    }

    private isEffectiveDm(): boolean {
        return gameState.reactive.isDm && !gameState.reactive.isFakePlayer;
    }

    private shapeInCurrentView(shape: GlobalId): boolean {
        const localId = getLocalId(shape, false);
        if (localId === undefined) return false;
        const shapeObj = getShape(localId);
        if (shapeObj === undefined) return false;
        if (shapeObj.floorId !== floorState.currentFloor.value?.id) return false;
        if (shapeObj.layerName === LayerName.Dm && !this.isEffectiveDm()) return false;
        return true;
    }

    private ensureTick(): void {
        if (this.tickTimer !== undefined) return;
        if (!focusState.speakerFocusEnabled) return;
        this.tickTimer = setInterval(this.tick, TICK_MS);
    }

    private stopTick(): void {
        if (this.tickTimer !== undefined) clearInterval(this.tickTimer);
        this.tickTimer = undefined;
    }

    private tick = (): void => {
        if (!focusState.speakerFocusEnabled) {
            this.stopTick();
            return;
        }
        const now = performance.now();

        // Foco que esperou o fim do pan (ou do anel do mestre, ou da
        // escolha de ponto) so acontece se ainda fizer sentido.
        if (this.pendingSpeaker !== null) {
            const pending = this.pendingSpeaker;
            if (now >= pending.expiresAt || !this.arbiter.isSpeaking(pending.shape, now)) {
                this.pendingSpeaker = null;
            } else if (this.canSpeakerMoveCamera()) {
                this.pendingSpeaker = null;
                this.focusSpeaker(pending.shape);
            }
        }

        const winner = this.arbiter.tick(now);
        if (winner !== null) {
            if (this.canSpeakerMoveCamera()) {
                this.focusSpeaker(winner as GlobalId);
            } else {
                // Arrastando, pausado, com anel do mestre na tela ou
                // escolhendo ponto: espera um pouco. So acontece se
                // liberar e a pessoa ainda estiver falando; pausado
                // por muito tempo nao puxa a camera ao retomar.
                this.pendingSpeaker = { shape: winner as GlobalId, expiresAt: now + PENDING_TTL_MS };
            }
        }

        if (this.arbiter.speakingCount === 0 && this.pendingSpeaker === null) {
            this.stopTick();
        }
    };

    private canSpeakerMoveCamera(): boolean {
        if (focusState.picking) return false;
        if (focusState.spotlight !== null) return false;
        return canMoveCamera({ localPaused: focusState.localPaused, panning: panTool.active.value });
    }

    private focusSpeaker(shape: GlobalId): void {
        if (!this.shapeInCurrentView(shape)) return;
        const localId = getLocalId(shape, false);
        const shapeObj = localId === undefined ? undefined : getShape(localId);
        if (shapeObj === undefined) return;
        this.glideTo(shapeObj.center);
    }

    private clearSpotlight(): void {
        focusState.spotlight = null;
        if (this.spotlightTimer !== undefined) clearTimeout(this.spotlightTimer);
        this.spotlightTimer = undefined;
    }

    private cancelGlide(): void {
        this.glide = null;
        cancelAnimationFrame(this.rafId);
    }

    /**
     * Desliza o centro da tela ate o ponto, no zoom atual. Alvo ja
     * perto do centro nao move nada. Movimento reduzido salta direto.
     */
    private glideTo(target: GlobalPoint): void {
        const local = g2l(target);
        const distancePx = Math.hypot(local.x - window.innerWidth / 2, local.y - window.innerHeight / 2);
        if (withinDeadzone(distancePx)) return;

        if (prefersReducedMotion()) {
            this.cancelGlide();
            setCenterPosition(target);
            return;
        }

        this.glide = {
            from: positionSystem.screenCenter,
            to: target,
            startedAt: performance.now(),
            durationMs: glideDurationMs(distancePx),
        };
        cancelAnimationFrame(this.rafId);
        this.rafId = requestAnimationFrame(this.glideFrame);
    }

    private glideFrame = (): void => {
        const glide = this.glide;
        if (glide === null) return;
        // A mao do jogador sempre vence o deslize.
        if (panTool.active.value || focusState.localPaused) {
            this.glide = null;
            return;
        }
        const now = performance.now();
        const progress = glide.durationMs <= 0 ? 1 : (now - glide.startedAt) / glide.durationMs;
        const center = glidePoint(glide.from, glide.to, progress);
        this.centerOn(toGP(center.x, center.y));
        if (progress >= 1) {
            this.glide = null;
            floorSystem.invalidateAllFloors();
            sendClientLocationOptions(false);
            return;
        }
        floorSystem.invalidateVisibleFloors();
        this.rafId = requestAnimationFrame(this.glideFrame);
    };

    private centerOn(point: GlobalPoint): void {
        const state = positionState.readonly;
        if (!Number.isFinite(state.zoom) || state.zoom <= 0) return;
        const panX = window.innerWidth / (2 * state.zoom) - point.x;
        const panY = window.innerHeight / (2 * state.zoom) - point.y;
        positionSystem.increasePan(panX - state.panX, panY - state.panY);
    }
}

export const focusSystem = new FocusSystem();
registerSystem("focus", focusSystem, false);
