import type { LocalId } from "../../../core/id";
import { buildState } from "../../../core/systems/state";

interface ReactiveSelectedState {
    focus: LocalId | undefined;
    selected: Set<LocalId>;
}

const state = buildState<ReactiveSelectedState>({
    focus: undefined,
    selected: new Set(),
});

export const selectedState = {
    ...state,
};

export function getSingleSelectedShapeId(
    selected: ReadonlySet<LocalId>,
    focus: LocalId | undefined,
): LocalId | undefined {
    if (selected.size !== 1) return undefined;
    if (focus !== undefined && selected.has(focus)) return focus;
    return selected.values().next().value;
}
