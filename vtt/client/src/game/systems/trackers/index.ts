import { reactive, watchEffect } from "vue";
import type { DeepReadonly, Reactive } from "vue";

import type { ApiCoreShape } from "../../../apiTypes";
import { eventBus } from "../../../core/eventBus";
import { hooks } from "../../../core/hooks";
import type { LocalId } from "../../../core/id";
import { SERVER_SYNC, type Sync } from "../../../core/models/types";
import { registerSystem } from "../../../core/systems";
import type { ShapeSystem, SystemInformMode } from "../../../core/systems/models";
import { uuidv4 } from "../../../core/utils";
import { activeShapeStore } from "../../../store/activeShape";
import { getGlobalId, getShape } from "../../id";
import { tokenFxSystem } from "../tokenFx";
import { conditionIdsFromLabels, isHpTrackerName } from "../tokenFx/logic";

import { partialTrackerToServer, toUiTrackers, trackersFromServer, trackersToServer } from "./conversion";
import {
    sendShapeCreateTracker,
    sendShapeRemoveTracker,
    sendShapeUpdateTracker,
    sendShapeSwapTrackerOrdering,
} from "./emits";
import type { Tracker, TrackerId, UiTracker } from "./models";
import { createEmptyUiTracker } from "./utils";

interface TrackerState {
    id: LocalId | undefined;
    trackers: UiTracker[];
}

class TrackerSystem implements ShapeSystem<Tracker[]> {
    private data = new Map<LocalId, Tracker[]>();
    private _state: Reactive<TrackerState>;

    constructor() {
        this._state = reactive({
            id: undefined,
            trackers: [],
        });
    }

    // CORE

    clear(): void {
        this.dropState();
        this.data.clear();
    }

    drop(id: LocalId): void {
        this.data.delete(id);
        if (this._state.id === id) {
            this.dropState();
        }
    }

    import(id: LocalId, data: Tracker[], mode: SystemInformMode): void {
        if (data.length === 0) return;

        let newData = data;
        if (mode !== "load") {
            newData = data.map((t) => ({ ...t, uuid: uuidv4() as unknown as TrackerId }));
        }
        this.data.set(id, newData);
        // Carga inicial ou troca de cena: semeia a vida conhecida sem
        // disparar numero de dano ou cura.
        const globalId = getGlobalId(id);
        if (globalId !== undefined) {
            for (const tracker of newData) {
                if (isHpTrackerName(tracker.name)) tokenFxSystem.seedHp(globalId, tracker.value);
            }
        }
    }

    export(id: LocalId): Tracker[] {
        return this.data.get(id) ?? [];
    }

    toServerShape(id: LocalId, data: ApiCoreShape): void {
        const uuid = getGlobalId(id);
        if (uuid === undefined) return;
        data.trackers = trackersToServer(uuid, this.getAll(id));
    }

    fromServerShape(data: ApiCoreShape): Tracker[] {
        return trackersFromServer(...data.trackers);
    }

    // REACTIVE

    get state(): DeepReadonly<Reactive<TrackerState>> {
        return this._state;
    }

    loadState(id: LocalId): void {
        this._state.id = id;
        this.updateTrackerState();
    }

    dropState(): void {
        this._state.id = undefined;
    }

    updateTrackerState(): void {
        const id = this._state.id!;

        const trackers = toUiTrackers(this.data.get(id) ?? [], id);
        trackers.push(createEmptyUiTracker(id));
        this._state.trackers = trackers;
    }

    // BEHAVIOUR

    private getOrCreateForShape(id: LocalId): Tracker[] {
        let idTrackers = this.data.get(id);
        if (idTrackers === undefined) {
            idTrackers = [];
            this.data.set(id, idTrackers);
        }
        return idTrackers;
    }

    get(id: LocalId, trackerId: TrackerId): DeepReadonly<Tracker> | undefined {
        return this.getAll(id).find((t) => t.uuid === trackerId);
    }

    getAll(id: LocalId): DeepReadonly<Tracker[]> {
        return this.data.get(id) ?? [];
    }

    getPreviousTrackerId(id: LocalId, trackerId: TrackerId): TrackerId | undefined {
        const trackers = this.data.get(id) ?? [];
        for (let i = 1; i < trackers.length; i++) {
            const trackerInList = trackers[i];
            if (trackerId === trackerInList!.uuid) {
                return trackers[i - 1]!.uuid;
            }
        }
    }

    getNextTrackerId(id: LocalId, trackerId: TrackerId): TrackerId | undefined {
        const trackers = this.data.get(id) ?? [];
        for (let i = 0; i < trackers.length - 1; i++) {
            const trackerInList = trackers[i];
            if (trackerId === trackerInList!.uuid) {
                return trackers[i + 1]!.uuid;
            }
        }
    }

    add(id: LocalId, tracker: Tracker, syncTo: Sync): void {
        if (syncTo.server) {
            const gId = getGlobalId(id);
            if (gId) sendShapeCreateTracker(trackersToServer(gId, [tracker])[0]!);
        }

        this.getOrCreateForShape(id).push(tracker);
        // Tracker de vida recem-criado e semente, nao dano nem cura.
        const globalId = getGlobalId(id);
        if (globalId !== undefined && isHpTrackerName(tracker.name)) {
            tokenFxSystem.seedHp(globalId, tracker.value);
        }
        if (conditionIdsFromLabels([tracker.name]).length > 0) tokenFxSystem.refresh();

        if (id === this._state.id) this.updateTrackerState();

        if (tracker.draw) getShape(id)?.invalidate(false);

        eventBus.emit("tracker:added", { id, tracker, syncTo });
    }

    update(id: LocalId, trackerId: TrackerId, delta: Partial<Tracker>, syncTo: Sync): void {
        const tracker = this.data.get(id)?.find((t) => t.uuid === trackerId);
        if (tracker === undefined) return;

        delta = hooks.pipe("pre:tracker:update", delta, { id, tracker, syncTo });

        if (syncTo.server) {
            const shape = getGlobalId(id);
            if (shape)
                sendShapeUpdateTracker({
                    ...partialTrackerToServer({
                        ...delta,
                    }),
                    shape,
                    uuid: trackerId,
                });
        }

        const oldDrawTracker = tracker.draw;
        const oldHpValue = isHpTrackerName(tracker.name) ? tracker.value : undefined;

        Object.assign(tracker, delta);

        // Vida do token ou da ficha mudou: numero flutuante com a
        // diferenca. Temporario nao conta e mesmo valor nao dispara.
        const globalId = getGlobalId(id);
        if (globalId !== undefined && isHpTrackerName(tracker.name)) {
            if (oldHpValue === undefined) tokenFxSystem.seedHp(globalId, tracker.value);
            else if (tracker.value !== oldHpValue) tokenFxSystem.observeHp(globalId, tracker.value);
        }

        if (id === this._state.id) this.updateTrackerState();

        if (tracker.draw || oldDrawTracker) getShape(id)?.invalidate(false);

        eventBus.emit("tracker:updated", { id, trackerId, delta, syncTo });
    }

    remove(id: LocalId, trackerId: TrackerId, syncTo: Sync): void {
        if (syncTo.server) {
            const shape = getGlobalId(id);
            if (shape) sendShapeRemoveTracker({ shape, value: trackerId });
        }

        const oldTracker = this.get(id, trackerId);

        this.data.set(id, this.data.get(id)?.filter((tr) => tr.uuid !== trackerId) ?? []);
        if (oldTracker !== undefined && conditionIdsFromLabels([oldTracker.name]).length > 0) {
            tokenFxSystem.refresh();
            getShape(id)?.invalidate(true);
        }

        if (id === this._state.id) this.updateTrackerState();

        if (oldTracker?.draw === true) getShape(id)?.invalidate(false);

        eventBus.emit("tracker:removed", { id, trackerId, syncTo });
    }

    swapTrackerPositions(id: LocalId, tracker1Id: TrackerId, tracker2Id: TrackerId, syncTo: Sync): void {
        const trackers = this.data.get(id) ?? [];
        const t1Index = trackers.findIndex((ele) => ele.uuid === tracker1Id);
        const t2Index = trackers.findIndex((ele) => ele.uuid === tracker2Id);
        const tracker1 = trackers[t1Index];
        const tracker2 = trackers[t2Index];
        if (tracker1 && tracker2) {
            const shape = getGlobalId(id);
            if (shape) {
                if (syncTo === SERVER_SYNC)
                    sendShapeSwapTrackerOrdering({ shape: shape, tracker: tracker1Id, other_tracker: tracker2Id });
                trackers[t1Index] = tracker2;
                trackers[t2Index] = tracker1;
                if (id === this._state.id) this.updateTrackerState();
            }
        }
    }
}

export const trackerSystem = new TrackerSystem();
registerSystem("trackers", trackerSystem, true);

// Tracker System state is active whenever a shape is selected due to the quick selection info

watchEffect(() => {
    const id = activeShapeStore.state.id;
    if (id) trackerSystem.loadState(id);
    else trackerSystem.dropState();
});
