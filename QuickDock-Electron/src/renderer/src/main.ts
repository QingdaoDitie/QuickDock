import { createApp } from 'vue'
import App from './App.vue'
import { configurePluginManifests } from '../../shared/plugins'

async function start() {
  // Configure before setup() creates the settings draft or computes the first Dock layout.
  if (location.hash === '#editor' || location.hash === '#dock') {
    const result = await window.quickDock.pluginManifests()
    if (!result.ok) throw Error(result.message)
    configurePluginManifests(result.value)
  }
  createApp(App).mount('#app')
}
start().catch(error => {
  console.error(error)
  document.getElementById('app')!.textContent = '无法加载插件列表，请退出并重新启动 QuickDock。'
  window.quickDock.ready()
})
