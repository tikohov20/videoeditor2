import { createPinia } from 'pinia'
import state from '../../test/states/state-4.json';

declare module 'pinia' {
    export interface Pinia {
        $_export: () => string;
    }
}

const pinia = createPinia();
pinia.state.value = state;

type SerializableStore = {
    $id: string;
    $_hydrate?: () => void;
    $_serialize?: () => unknown;
};

const stores = new Map<string, SerializableStore>();

pinia.use((context) => {
    const store = context.store as unknown as SerializableStore;
    stores.set(store.$id, store);
    store.$_hydrate?.();
});

function serializePiniaState() {
    const exportedState: Record<string, unknown> = {};
    Object.keys(pinia.state.value).forEach((key) => {
        const store = stores.get(key);
        exportedState[key] = store?.$_serialize?.() ?? pinia.state.value[key];
    });
    return exportedState;
}

Object.assign(pinia, {
    $_export: () => {
        const blob = new Blob([JSON.stringify(serializePiniaState(), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'state.json';
        link.click();
    },
});

export default pinia;
