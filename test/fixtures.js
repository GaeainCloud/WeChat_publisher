import { readConfig } from '../src/config.js';

export function readTestConfig(env) {
  const config = readConfig({ ...env, PUBLIC_BASE_URL: 'https://publish.example.com', EGRESS_IPS: '8.8.8.8' });
  return { ...config, host: '127.0.0.1', publicUrl: `http://127.0.0.1:${config.port}`, local: true, egressIps: [], trustProxy: false };
}

export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7mkAAAAASUVORK5CYII=';
const json = value => ({ status:200, headers:{}, body:Buffer.from(JSON.stringify(value)) });
export function mockWechat() {
  const state={ calls:[], documents:new Map(), uploads:0, failCheck:false, loseSubmit:false, failRead:false, stripImage:false, rejectSubmit:false };
  state.request = async (urlString, options) => {
    const url = new URL(urlString), path = url.pathname;
    const payload = options?.headers?.['content-type'] === 'application/json' && options.body ? JSON.parse(options.body.toString()) : {};
    state.calls.push({ path, payload });
    if (path === '/cgi-bin/stable_token') {
      if(state.failCheck) return json({errcode:40164,errmsg:'invalid ip 8.8.4.4, not in whitelist'});
      return json({ access_token:`token-${payload.appid}`, expires_in:7200 });
    }
    const account = url.searchParams.get('access_token')?.slice('token-'.length);
    if(path === '/cgi-bin/draft/count') return json({total_count:[...state.documents.values()].filter(d=>d.account===account).length});
    if(path === '/cgi-bin/media/uploadimg') { state.uploads++; return json({url:`https://mmbiz.qpic.cn/test-${state.uploads}.png`}); }
    if(path === '/cgi-bin/material/add_material') { state.uploads++; return json({media_id:`cover-${account}-${state.uploads}`}); }
    if(path === '/cgi-bin/draft/add') {
      if(state.rejectSubmit) return json({errcode:45009,errmsg:'quota exceeded'});
      const id=`draft-${state.documents.size+1}`; state.documents.set(id,{account,articles:payload.articles});
      if(state.loseSubmit) throw new Error('simulated lost response');
      return json({media_id:id});
    }
    if(path === '/cgi-bin/draft/get') {
      if(state.failRead) throw new Error('simulated read failure');
      const draft=state.documents.get(payload.media_id);
      if(!draft || draft.account!==account) return json({errcode:40007});
      const news=structuredClone(draft.articles);
      if(state.stripImage) news[0].content=news[0].content.replace(/<img[^>]*>/g,'');
      return json({news_item:news});
    }
    if(path === '/cgi-bin/draft/batchget') return json({total_count:state.documents.size,item:[...state.documents].filter(([,d])=>d.account===account).map(([id,d])=>({media_id:id,content:{news_item:d.articles}}))});
    throw new Error(`Unexpected endpoint ${path}`);
  };
  return state;
}
