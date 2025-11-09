import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App'; // <-- This now points to your new.tsx file
import './index.css'; // <-- This imports the Tailwind styles

const root = createRoot(document.getElementById('root')!);
root.render(<App />);