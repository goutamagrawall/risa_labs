// The analytics engine lives in supabase/functions/api/lib/engine.js (used by the API and copilot).
// The browser needs the identical file: copy it into public/lib. `npm test` fails if they drift.
import fs from 'fs';
fs.copyFileSync('supabase/functions/api/lib/engine.js', 'public/lib/engine.js');
console.log('engine.js synced to public/lib');
