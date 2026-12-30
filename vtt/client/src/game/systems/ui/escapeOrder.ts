/**
 * Ordem de abertura das superfícies da casca, para o Esc fechar só a
 * camada mais recente, uma por vez.
 *
 * Módulo puro de propósito: o coordenador em shell.ts liga isto aos
 * estados reais e os testes exercitam a ordem sem montar o jogo inteiro.
 */

export type ShellSurface = "tool" | "drawer" | "scenes" | "chat" | "diceResult";

export class EscapeOrder {
    private order: ShellSurface[] = [];

    markOpen(surface: ShellSurface): void {
        this.markClosed(surface);
        this.order.push(surface);
    }

    markClosed(surface: ShellSurface): void {
        const index = this.order.indexOf(surface);
        if (index >= 0) this.order.splice(index, 1);
    }

    /** Superfície mais recente ainda aberta segundo o predicado, sem fechar nada. */
    mostRecent(isOpen: (surface: ShellSurface) => boolean): ShellSurface | undefined {
        for (let i = this.order.length - 1; i >= 0; i--) {
            const surface = this.order[i]!;
            if (isOpen(surface)) return surface;
        }
        return undefined;
    }

    clear(): void {
        this.order = [];
    }
}
