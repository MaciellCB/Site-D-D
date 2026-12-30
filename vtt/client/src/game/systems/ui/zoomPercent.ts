/**
 * Porcentagem de zoom mostrada no chip, relativa ao enquadramento padrão.
 *
 * zoomDisplay vai de 0 (bem perto) a 1 (bem longe), com 0,5 sendo o
 * padrão. A curva é a mesma de core/conversions, mas ancorada no padrão:
 * 100% é o enquadramento padrão, e clicar na porcentagem volta para ele.
 */

export const DEFAULT_ZOOM_DISPLAY = 0.5;

function zoomCurve(display: number): number {
    return 1 / (-5 / 3 + (28 / 15) * Math.exp(1.83 * display));
}

export function zoomPercent(display: number): number {
    return Math.round((100 * zoomCurve(display)) / zoomCurve(DEFAULT_ZOOM_DISPLAY));
}
