import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import { ToastProvider } from './components/common/ToastContext.tsx'
import './i18n'
import './index.css'
import './styles/figma.css'
// Last on purpose: later rules of equal weight win over the baseline Kit stylesheets.
import './styles/design-overlay.css'

import { installGlobalFetchWrapper } from './services/fetchWrapper'
import { initA11yFromStorage } from './services/a11y'

installGlobalFetchWrapper()
initA11yFromStorage()

// Render the React application
ReactDOM.createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)