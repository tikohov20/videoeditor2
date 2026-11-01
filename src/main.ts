import { createApp } from 'vue';
import App from './ui/App.vue';
import './styles.css';
import { requestPersistentStorage } from './storage/projectRepository';

createApp(App).mount('#app');
void requestPersistentStorage();
