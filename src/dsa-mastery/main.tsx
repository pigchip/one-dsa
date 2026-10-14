import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const register = async () => {
      const script = new URL(`${import.meta.env.BASE_URL}dsa-mastery-sw.js`, location.href).href
      const oldScope = new URL(import.meta.env.BASE_URL, location.href).href
      for (const registration of await navigator.serviceWorker.getRegistrations()) {
        const worker = registration.active ?? registration.waiting ?? registration.installing
        if (registration.scope === oldScope && worker?.scriptURL === script) {
          await registration.unregister()
        }
      }
      await navigator.serviceWorker.register(script, {
        scope: `${import.meta.env.BASE_URL}dsa-mastery/`,
      })
    }
    void register().catch((error: unknown) => console.error('DSA offline shell registration failed:', error))
  })
}

createRoot(document.getElementById('dsa-mastery-root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
