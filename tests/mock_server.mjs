// Local-only: runs the real server but intercepts calls to the Gemini endpoint with a scripted model that
// decides tool calls from the user's question. Lets us test the full browser -> /api/chat -> tools -> UI path offline.
process.env.GEMINI_API_KEY = 'mock'; process.env.PORT = process.env.PORT || '3124';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (!String(url).includes('generativelanguage')) return realFetch(url, opts);
  const body = JSON.parse(opts.body); const c = body.contents; const last = c[c.length - 1];
  const userText = [...c].reverse().find((x) => x.role === 'user' && x.parts[0].text)?.parts[0].text || '';
  const fr = last.parts.filter((p) => p.functionResponse).map((p) => p.functionResponse);
  const call = (name, args) => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }] });
  const say = (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] });
  let res;
  if (!fr.length) {
    if (/cost per/i.test(userText)) res = call('get_data_dictionary', {});
    else if (/task/i.test(userText)) res = call('get_recommendations', {});
    else res = call('get_campaign_performance', {});
  } else {
    const r = fr[0].response.result;
    if (fr[0].name === 'get_data_dictionary') res = say('**I can\'t compute cost per won deal from this data.** The source has no spend or budget for sponsor campaigns (data limit #2). Enter spend on the Campaigns tab and I can calculate it.\n\nClosest supported answer: deals per touch by channel.');
    else if (fr[0].name === 'get_recommendations') { const leak = r.recommendations.find((x) => x.id === 'leak-qualified-no-opp'); res = fr[0].name === 'get_recommendations' && !c.some((x) => x.parts.some((p) => p.functionCall?.name === 'propose_task')) ? call('propose_task', { title: leak.task.title, owner_name: leak.task.owner_name, due_date: leak.task.due_date, priority: 'high', rationale: leak.evidence }) : say('done'); }
    else if (fr[0].name === 'propose_task') res = say('I drafted a task for the biggest leak (qualified brands with no deal). **Confirm it in the card below** to add it to the board.');
    else { const cs = r.campaigns; const w = cs.filter((x) => x.won_deals === 0 && x.opportunities > 0); res = say(`**Stop or redesign: ${w.map((x) => x.campaign_name).join(', ')}.** As of ${r.as_of} they produced ${w.reduce((a, x) => a + x.opportunities, 0)} opportunities and 0 confirmed deals.\n\n| Campaign | Opps | Won |\n|---|---|---|\n${cs.map((x) => `| ${x.campaign_name} | ${x.opportunities} | ${x.won_deals} |`).join('\n')}\n\nEvidence: campaign funnel tool. Assumption: none.`); }
  }
  return new Response(JSON.stringify(res), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
await import('../server.js');
