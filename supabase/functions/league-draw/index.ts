import { generateSchedule } from './generator.js';

Deno.serve(async request => {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key || request.method !== 'POST' || request.headers.get('authorization') !== 'Bearer ' + key) {
    return new Response(null, {status: 403});
  }
  async function rpc(name: string, args = {}) {
    const response = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/league_worker_' + name, {
      method: 'POST', headers: {apikey: key!, authorization: 'Bearer ' + key, 'content-type': 'application/json'},
      body: JSON.stringify(args)
    });
    if (!response.ok) throw new Error(name + ' failed (' + response.status + ')');
    return response.json();
  }
  const task = await rpc('claim');
  if (task) {
    const result = generateSchedule(task.input, {checkpoint: task.checkpoint, timeLimitMs: 750});
    await rpc('finish', {p_lease: task.lease, p_result: result});
  }
  return new Response(null, {status: 204});
});
