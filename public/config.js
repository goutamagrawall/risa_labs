// Where the frontend finds its backend. GitHub Pages serves this folder; the API is a Supabase Edge Function.
window.SGC_CONFIG = {
  apiBase: 'https://ernrozntxszvujjxexic.supabase.co/functions/v1/api',
  publishableKey: 'sb_publishable_DvIjX02gXIS71A8j1LJc_w_wDzM8pR6', // public by design (no data access: table has RLS, no policies)
  dataUrl: './data/base.json',
};
// Local development (npm run dev) talks to the local server instead.
if (['localhost', '127.0.0.1'].includes(location.hostname)) window.SGC_CONFIG.apiBase = '/api';
