import { apiFetchJson, clickNav, hasErrorBoundary } from './helpers.mjs';

export async function runSuiteWorkflowsDag({ page, record }) {
  const uiOk = (await clickNav(page, 'Workflows')) && !(await hasErrorBoundary(page));

  // Wielonodowy graf DAG: trigger -> agent -> condition -> prompt -> output
  const nodes = [
    { id: 'n_trigger', type: 'trigger', title: 'Start', x: 40, y: 120, data: { type: 'trigger', config: { mode: 'manual' } } },
    { id: 'n_agent', type: 'agent', title: 'Analizator', x: 240, y: 120, data: { type: 'agent', config: { prompt: 'Podsumuj dane testowe' } } },
    { id: 'n_condition', type: 'condition', title: 'Czy OK?', x: 440, y: 120, data: { type: 'condition', config: { mode: 'deterministic', expression: 'true' } } },
    { id: 'n_prompt', type: 'prompt', title: 'Formatuj MD', x: 640, y: 120, data: { type: 'prompt', config: { template: '{{input}}' } } },
    { id: 'n_output', type: 'output', title: 'Wynik', x: 840, y: 120, data: { type: 'output', config: { destination: 'vault' } } },
  ];
  const connections = [
    { id: 'c1', fromNodeId: 'n_trigger', fromPortId: 'out', toNodeId: 'n_agent', toPortId: 'in' },
    { id: 'c2', fromNodeId: 'n_agent', fromPortId: 'out', toNodeId: 'n_condition', toPortId: 'in' },
    { id: 'c3', fromNodeId: 'n_condition', fromPortId: 'true', toNodeId: 'n_prompt', toPortId: 'in' },
    { id: 'c4', fromNodeId: 'n_prompt', fromPortId: 'out', toNodeId: 'n_output', toPortId: 'in' },
  ];

  const createRes = await apiFetchJson(page, '/api/workflows', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Verify DAG 5-Node',
      nodes,
      connections,
    }),
  });
  const wfId = createRes.json?.workflow?.id || createRes.json?.id;
  let putStatus = 0;
  let getStatus = 0;
  let persistedNodes = 0;
  let persistedConns = 0;
  let delStatus = 0;

  if (wfId) {
    const putRes = await apiFetchJson(page, `/api/workflows/${encodeURIComponent(wfId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Verify DAG 5-Node (Updated)',
        nodes,
        connections,
      }),
    });
    putStatus = putRes.status;

    const getRes = await apiFetchJson(page, `/api/workflows/${encodeURIComponent(wfId)}`);
    getStatus = getRes.status;
    const wf = getRes.json?.workflow || getRes.json;
    persistedNodes = Array.isArray(wf?.nodes) ? wf.nodes.length : 0;
    persistedConns = Array.isArray(wf?.connections) ? wf.connections.length : 0;

    const delRes = await apiFetchJson(page, `/api/workflows/${encodeURIComponent(wfId)}`, {
      method: 'DELETE',
    });
    delStatus = delRes.status;
  }

  const ok =
    uiOk &&
    (createRes.status === 200 || createRes.status === 201) &&
    putStatus === 200 &&
    getStatus === 200 &&
    persistedNodes === 5 &&
    persistedConns === 4 &&
    delStatus >= 200 &&
    delStatus < 300;

  record(
    '[Workflows] DAG 5 nodów (POST → PUT → GET → DELETE)',
    ok,
    `UI=${uiOk}, POST=${createRes.status}, PUT=${putStatus}, GET=${getStatus}(nodes=${persistedNodes},conns=${persistedConns}), DEL=${delStatus}`,
  );
}
