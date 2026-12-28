/* eslint-disable @typescript-eslint/explicit-function-return-type */
import type { RouteRecordRaw } from "vue-router";

import { router } from ".";

const Game = () => import("../game/Game.vue");

const routes: RouteRecordRaw[] = [
    {
        path: "/",
        component: { render: () => null },
    },
    {
        path: "/game/:creator/:room",
        component: Game,
        name: "game",
        meta: {
            auth: true,
        },
    },
];

export function bootstrapRouter(): void {
    for (const route of routes) {
        router.addRoute(route);
    }
}
