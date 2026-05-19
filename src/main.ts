import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.scss'
import App from './App.vue'
import env from "./environment";
// import state from "../test/states/state-3.json"
const pinia = createPinia();

// pinia.state.value = state;
pinia.use((context) => {
    context.options.actions.$_hydrate && context.options.actions.$_hydrate()
});

const app = createApp(App)

app.use(pinia).mount('#app');

app.config.errorHandler = (err) => {
    throw err;
}
app.config.globalProperties.$env = env;
