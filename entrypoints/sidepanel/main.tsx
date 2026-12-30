import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App.tsx';

import './style.css';
import { applyCachedTheme } from '@/lib/theme';

// 渲染之前先套用上次的主题，避免深色模式下打开侧边栏时闪一下白屏
applyCachedTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
