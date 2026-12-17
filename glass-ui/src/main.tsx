import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

const host = document.createElement('div')
host.id = 'glass-ui-integration'
host.className = 'glass-ui'
document.body.appendChild(host)

createRoot(host).render(
  <App />,
)
