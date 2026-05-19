function numberFromEnv(value: string | undefined, fallback: number) {
    if (!value) return fallback;

    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 1 ? parsed : fallback;
}

export default {
    canvasDefaultWidth: numberFromEnv(import.meta.env.VITE_APP_CANVAS_DEFAULT_WIDTH, 1024),
    canvasDefaultHeight: numberFromEnv(import.meta.env.VITE_APP_CANVAS_DEFAULT_HEIGHT, 576),
}
