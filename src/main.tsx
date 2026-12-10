import { StrictMode, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './admin.css';
import './experience.css';
import './motion.css';
class ErrorBoundary extends Component<{children:ReactNode},{error:boolean}>{state={error:false};static getDerivedStateFromError(){return {error:true};}render(){return this.state.error?<main className="fatal"><img src="/icon.svg" width="48"/><h1>Sahifani qayta ochish kerak</h1><p>Saqlangan ma’lumotlaringiz serverda qoladi.</p><button onClick={()=>location.reload()}>Yangilash</button></main>:this.props.children;}}
const syncVisualViewport=()=>document.documentElement.style.setProperty('--visual-viewport-height',`${Math.round(window.visualViewport?.height||window.innerHeight)}px`);
syncVisualViewport();window.visualViewport?.addEventListener('resize',syncVisualViewport);window.visualViewport?.addEventListener('scroll',syncVisualViewport);window.addEventListener('orientationchange',syncVisualViewport);
createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><App/></ErrorBoundary></StrictMode>);
if(import.meta.env.PROD&&'serviceWorker' in navigator)window.addEventListener('load',()=>{void navigator.serviceWorker.register('/sw.js').catch(()=>{});});
