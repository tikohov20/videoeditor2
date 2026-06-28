// @ts-nocheck
/// <reference types="vitest" />
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

// https://vitejs.dev/config/
export default defineConfig({
    plugins: [vue()],
    build: {
        rolldownOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: "vue-vendor",
                            test: /node_modules[\\/](vue|@vue|pinia)[\\/]/,
                            priority: 4,
                        },
                        {
                            name: "media-vendor",
                            test: /node_modules[\\/](mp4box|mp4-muxer|omggif|canvas)[\\/]/,
                            priority: 3,
                        },
                        {
                            name: "math-vendor",
                            test: /node_modules[\\/]mathjs[\\/]/,
                            priority: 2,
                        },
                        {
                            name: "icon-vendor",
                            test: /node_modules[\\/]@fortawesome[\\/]/,
                            priority: 1,
                        },
                    ],
                },
            },
        },
    },
    resolve: {
        alias: {
            '@': resolve(__dirname, './src'),
        }
    },
    css: {
        preprocessorOptions: {
            scss: {
                additionalData: `@use "@/assets/styles/variables.scss" as *;@use "@/assets/styles/mixins.scss" as *;`
            }
        }
    },
    test: {
        environment: "jsdom",
        exclude: [
            "**/node_modules/**",
            "**/dist/**",
        ],
        globals: true,
        // server: {
        //     deps: {
        //         inline: ['vitest-canvas-mock']
        //     }
        // },
        // canvas module doesn't support multi thread ?!
        // poolOptions: {
            // threads: {
                // singleThread: true
            // }
        // },
        // environmentOptions: {
        //     jsdom: {
        //         resources: 'usable',
        //     },
        // },
        coverage: {
            provider: 'v8'
        },
    },
})
