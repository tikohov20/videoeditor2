export enum ANIMATION_STATE {
    PLAYING = 'playing',
    PAUSED = 'paused',
}

export function createAnimation(fps: number, callback: (increment: number) => void) {
    let state = ANIMATION_STATE.PAUSED;
    let fpsInterval = 1000 / fps;
    let then: DOMHighResTimeStamp;
    let now: DOMHighResTimeStamp;
    let elapsed: DOMHighResTimeStamp;

    function animate(newtime: DOMHighResTimeStamp = window.performance.now()) {
        if (state === ANIMATION_STATE.PAUSED) {
            return;
        }

        requestAnimationFrame(animate);

        now = newtime;
        elapsed = now - then;

        if (elapsed > fpsInterval) {
            then = now - (elapsed % fpsInterval);
            callback(fpsInterval);
        }
    }

    return {
        start() {
            state = ANIMATION_STATE.PLAYING;
            then = window.performance.now();
            animate(then);
        },
        stop() {
            state = ANIMATION_STATE.PAUSED;
        },
        getState() {
            return state;
        }
    }
}
