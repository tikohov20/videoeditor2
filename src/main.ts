import { createApp } from 'vue'
import pinia from './store';
import './style.scss'
import App from './App.vue'
import env from './environment';

const app = createApp(App);
app.use(pinia).mount('#app');
app.config.errorHandler = (err) => {
    throw err;
}
app.config.globalProperties.$env = env;
