import type { GlobalId } from "../../core/id";
import { socket } from "../api/socket";
import { getGlobalId } from "../id";
import { accessSystem } from "../systems/access";
import { gameState } from "../systems/game/state";
import { playerSystem } from "../systems/players";
import { getSingleSelectedShapeId, selectedState } from "../systems/selected/state";

import { galleryShortcutIndex, normalizeGallery, type CharacterGallery } from "./characterGallery";

/**
 * Atalhos 1 a 0 da galeria de imagens do personagem.
 *
 * Vive fora do painel da galeria de proposito: com um token selecionado
 * a tecla troca a imagem mesmo com a gaveta fechada. So age para quem
 * ja pode mexer na galeria (dono de verdade ou mestre, igual ao painel
 * em SelectionInfo), e o servidor confere a permissao de novo em cada
 * pedido. Sem imagem naquele numero, nada acontece.
 */

export interface GalleryShortcutTarget {
    shape: GlobalId;
    canManage: boolean;
}

export interface GalleryShortcutDeps {
    getTarget: () => GalleryShortcutTarget | null;
    fetchGallery: (shape: GlobalId) => Promise<CharacterGallery | null>;
    setActive: (shape: GlobalId, imageId: string) => Promise<void>;
}

export function createGalleryShortcutHandler(deps: GalleryShortcutDeps): (event: KeyboardEvent) => Promise<boolean> {
    let running = false;
    let pending: { shape: GlobalId; index: number } | null = null;

    async function apply(shape: GlobalId, index: number): Promise<void> {
        const gallery = await deps.fetchGallery(shape);
        if (gallery === null) return;
        const image = gallery.images[index];
        if (image === undefined || gallery.activeId === image.id) return;
        await deps.setActive(shape, image.id);
    }

    async function run(shape: GlobalId, index: number): Promise<void> {
        running = true;
        try {
            await apply(shape, index);
            // Tecla apertada durante a troca: vale a ultima, uma vez.
            while (pending !== null) {
                const next = pending;
                pending = null;
                // eslint-disable-next-line no-await-in-loop
                await apply(next.shape, next.index);
            }
        } catch {
            // Servidor recusou ou caiu: a imagem fica como esta.
        } finally {
            running = false;
            pending = null;
        }
    }

    return async (event: KeyboardEvent): Promise<boolean> => {
        const index = galleryShortcutIndex(event);
        if (index === null) return false;
        const target = deps.getTarget();
        if (target === null || !target.canManage) return false;
        event.preventDefault();
        if (running) {
            pending = { shape: target.shape, index };
            return true;
        }
        await run(target.shape, index);
        return true;
    };
}

interface GalleryResult {
    ok: boolean;
    gallery?: unknown;
}

function currentTarget(): GalleryShortcutTarget | null {
    const shapeId = getSingleSelectedShapeId(selectedState.reactive.selected, selectedState.reactive.focus);
    if (shapeId === undefined) return null;
    const shape = getGlobalId(shapeId);
    if (shape === undefined) return null;
    if (gameState.reactive.isDm) return { shape, canManage: true };
    const username = playerSystem.getCurrentPlayer()?.name;
    const canManage = username !== undefined && accessSystem.getAccess(shapeId, username)?.edit === true;
    return { shape, canManage };
}

/** Liga o atalho na janela; devolve a funcao que desliga. */
export function installCharacterImageShortcuts(): () => void {
    const handler = createGalleryShortcutHandler({
        getTarget: currentTarget,
        fetchGallery: async (shape) => {
            const result = (await socket.emitWithAck("Character.Images.Get", { shape })) as GalleryResult;
            return result?.ok ? normalizeGallery(result.gallery) : null;
        },
        setActive: async (shape, imageId) => {
            await socket.emitWithAck("Character.Images.SetActive", { shape, imageId });
        },
    });
    const listener = (event: KeyboardEvent): void => {
        void handler(event);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
}
