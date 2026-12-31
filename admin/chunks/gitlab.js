import{t as e}from"./assets/chunk-strings-BeSYlzs9.js";import{$r as it,Ai as ut,Ao as w,Bf as i,Br as a,Co as o,Cr as s,Di as c,Ei as l,Ey as u,Ff as d,Gy as f,Jr as p,Jx as ee,Kr as te,Ky as m,Li as h,Lo as ne,Lx as re,Oi as ie,Ox as g,Pi as _,Qn as ae,Qr as v,Rx as y,So as oe,Sr as b,Ss as se,Sy as ce,Ti as le,To as ue,Tr as de,Vf as x,Vr as et,Xg as tt,Xn as nt,Xr as rt,Yn as t,Yr as S,Zn as at,Zr as ot,_l as st,ai as C,au,bi as lt,ci as n,cr as r,cu,db as en,di as T,dr,dy as nn,ei,fi as an,gb as on,gr as sn,ii,ki as ln,lb as un,li,lr as E,lu,my as tr,oi,ou,pc as ir,pi as ar,py as or,qf as sr,qr as cr,ri,rr,sb as tn,si,su,ti,ub as lr,ui,ur,vb as nr,wr as rn,xi as ci,xo as dn,xy as cn,yi as di,yy as ea}from"./assets/shared-modules-BTORDxiz.js";import{B as ta,D as na,G as ra,H as ia,I as aa,K as oa,N as sa,P as ca,Q as la,R as ua,T as da,U as eo,V as to,W as no,Y as ro,_ as io,a as D,b as ao,c as oo,h as so,i as co,j as lo,l as uo,n as es,p as ts,q as ns,s as rs,t as is,u as as,v as os,x as ss,y as cs,z as ls}from"./assets/workflow-reads-CHNP_U-V.js";import{t as us}from"./assets/dir-sha-Ca2dQthq.js";import{n as ds}from"./assets/managed-paths-DAz6q8O7.js";var ec={workflow:{fork_not_editable:`The contributor doesn’t allow maintainers to edit this pull request.`,branch_in_use:`Another request ({$number}) is already open for this entry outside the CMS. Ask a developer to close it first.`},open_authoring:{publish_unsupported:`Only a maintainer can publish changes to this site. Mark your entry as In Review instead, and someone will take a look.`}},tc=`gitlab`,nc=`GitLab`,rc=`https://gitlab.com/api/v4`,ic=`https://api.netlify.com`,ac=`auth`,oc=`https://gitlab.com`,sc=`oauth/authorize`,cc=e=>li(e,tc,{name:`name`,login:`username`,profileURL:`web_url`}),lc=e=>`${e}/-/user_settings/personal_access_tokens?${new URLSearchParams({name:`Sveltia CMS`,scopes:`api,read_user`})}`,{signIn:uc,signOut:dc}=n(cc),el=/(?<owner>.+)\/(?<repo>[^/]+)$/,O={...un},k=e=>e.match(el)?.groups??{},A=e=>{let{owner:t,repo:n}=e??O;return encodeURIComponent(`${t}/${n}`)},j=(e,t)=>`/projects/${A(t)}/repository/branches/${encodeURIComponent(e)}`,tl=async(e,t)=>(await ar(j(e,t)))?.commit,M=async(e,t)=>(await tl(e,t))?.id,N=en({tree:`/-/tree`,blob:`/-/blob`,commit:`/-/commit`}),nl=`
  query($fullPath: ID!) {
    project(fullPath: $fullPath) {
      userPermissions {
        pushCode
      }
    }
  }
`,rl=async()=>{let e;try{e=await m(nl)}catch(e){if(y(e))throw e;let t=e?.cause?.status;throw lu(O,t===404?void 0:t)}return{found:!!e.project,canPush:!!e.project?.userPermissions.pushCode}},il=async()=>{let{found:e,canPush:t}=await rl();if(!t)throw cu(O.repo,e)},al=async()=>{await ne(w(O),async e=>({canPush:(await f(j(e))).can_push}))},ol=`
  query($fullPath: ID!) {
    project(fullPath: $fullPath) {
      repository {
        rootRef
      }
    }
  }
`,sl=async()=>{let e=await m(ol);return lr(O,{found:!!e.project,branch:e.project?.repository?.rootRef,getBaseURLs:N})},cl=`
  query($fullPath: ID!, $branch: String!) {
    project(fullPath: $fullPath) {
      repository {
        tree(ref: $branch) {
          lastCommit {
            sha
            message
          }
        }
      }
    }
  }
`,ll=e=>{an.current=e,nr(O,{branch:e?w(O):O.branch,repoURL:e?void 0:o(O,dn.current),getBaseURLs:N})},P=async()=>{let{repo:e,branch:t}=O,n=ui(),r;if(n){let e=await m(cl,{fullPath:oe(n)});ll(!!e.project&&!e.project.repository.tree?.lastCommit),r=an.current?void 0:e}if(!(r??=await(n?m(cl,{branch:w(O)}):m(cl))).project)throw au(`repository_not_found`,{repo:e});let{lastCommit:i}=r.project.repository.tree??{};if(!i)throw au(`branch_not_found`,{repo:e,branch:t});let{sha:a,message:o}=i;return{hash:a,message:o}},ul=async()=>ae(async e=>(await f(`/projects/${A()}/repository/branches?per_page=${at}&page=${e}`)).map(({name:e})=>e)),F=async(e,t,n={})=>{let r;try{r=await m(t,{...n,paths:e})}catch(r){if(e.length===1)throw r;let i=Math.ceil(e.length/2),a=await F(e.slice(0,i),t,n),o=await F(e.slice(i),t,n);return[...a,...o]}return r.project.repository.blobs.nodes},I=async(e,t,n={})=>{if(!e.length)return[];let{isSelfHosted:r=!1}=O,a=r?20:100,o=r?2:4;return(await i(tt(e,a),e=>F(e,t,n),{concurrency:o})).flat()},dl=`
  query($fullPath: ID!, $branch: String!, $paths: [String!]!) {
    project(fullPath: $fullPath) {
      repository {
        blobs(ref: $branch, paths: $paths) {
          nodes {
            path
            oid
          }
        }
      }
    }
  }
`,eu=async(e,t,n={})=>{let r=await I(e,t,n);return Object.fromEntries(r.map(e=>[e.path,e]))},L=({projectId:e,path:t,ref:n,lfs:r=!1})=>`/projects/${e}/repository/files/${encodeURIComponent(t)}/raw?${r?`lfs=true&`:``}ref=${encodeURIComponent(n)}`,tu=async(e,{ref:t,projectId:n=A()})=>{let r=Object.entries(e).filter(([,{size:e,rawTextBlob:t}])=>typeof t==`string`&&t.length<Number(e??0)&&nn(t)<Number(e));await i(r,async([e,r])=>{r.rawTextBlob=await f(L({projectId:n,path:e,ref:t}),{responseType:`text`})})},nu=100,R={base:void 0,fork:void 0},ru=()=>te(`gitlab`),z=()=>rt(O),B=e=>p(O,e),iu=async()=>{let{owner:e,repo:t}=O,{found:n,canPush:r}=await rl();if(!n)throw su(`${e}/${t}`);return{canWrite:r}},ct=async()=>{let{owner:e,repo:t}=O,n;try{n=await f(`/projects/${A()}`)}catch(n){throw y(n)?n:ou(`Failed to read the repository.`,`open_authoring.permission_check_failed`,{repo:`${e}/${t}`})}let{id:r,forking_access_level:i}=n;return R.base=r,{allowForking:i!==`disabled`}},ai=async()=>{let{repo:e}=O,t=g.account?.login,n=await ar(`/projects/${A({owner:t,repo:e})}`);if(n&&on(n.forked_from_project?.path_with_namespace,O)&&n.namespace?.kind===`user`&&n.namespace?.full_path===t)return R.fork=n.id,k(n.path_with_namespace)},ni=async()=>{let e=g.account?.login,t=(await f(`/projects/${A()}/forks?owned=true&per_page=${nu}`)).find(({namespace:t})=>t?.kind===`user`&&t?.full_path===e);if(t)return R.fork=t.id,k(t.path_with_namespace)},dt=async()=>await ai()??ni(),er=[`none`,`finished`],uu=async(e,t)=>{await cr({repoPath:`${e.owner}/${e.repo}`,attemptsLeft:t,checkFork:async()=>{let t;try{({import_status:t}=await f(`/projects/${A(e)}`))}catch{return`pending`}return t===void 0||er.includes(t)?`ready`:t===`failed`?`failed`:`pending`}})},du=async()=>{let e=g.account?.login;try{return await f(`/projects/${A({owner:e,repo:O.repo})}`),!0}catch{return!1}},ed=async()=>{let{owner:e,repo:t}=O,n=`/projects/${A()}/fork`,r=`${e.replaceAll(`/`,`-`)}-${t}`,i=await ta({repoPath:`${e}/${t}`,requestFork:()=>f(n,{method:`POST`}),requestRenamedFork:()=>f(n,{method:`POST`,body:{name:r,path:r}}),conflictStatuses:[400,409],isNameTaken:du}),a=k(i.path_with_namespace);return R.fork=i.id,await uu(a),a},td=async()=>{let e=!1;await v({repository:O,fetchAccess:iu,fetchFork:async()=>{let[t,n]=await Promise.all([ct(),dt()]);return{allowForking:e}=t,n},fetchForkingAllowed:()=>e,createFork:ed})},nd=async()=>{R.base=void 0,R.fork=void 0,await ot(td)},rd=67108864,id=new Set,ad=2e3,od=`
  query($fullPath: ID!, $branch: String!, $paths: [String!]!) {
    project(fullPath: $fullPath) {
      repository {
        blobs(ref: $branch, paths: $paths) {
          nodes {
            path
            oid
            lfsOid
          }
        }
      }
    }
  }
`,V=e=>e!==void 0&&typeof e!=`string`,sd=async(e,{ref:t,repoPath:n})=>{let{owner:r,repo:a}=n??O,o=await I([...new Set(e.map(({path:e})=>e))],od,{fullPath:`${r}/${a}`,branch:t}),s=new Map(o.map(e=>[e.path,e])),c=await i(e,async({path:e,data:t})=>{let n=s.get(e);return!n||t===void 0?!1:n.oid===await tr(t)||V(t)&&!!n.lfsOid&&n.lfsOid===await se(t,{algorithm:`SHA-256`})},{concurrency:d});return{matched:new Set(e.filter((e,t)=>c[t]).map(({path:e})=>e)),existing:new Set(s.keys())}},cd=async({ex:e,branch:t,repoPath:n,previousHead:r,actions:i,additions:a,recheck:o=!0})=>{let s=C(e)&&o;if(!r||oi(e,[422]))return{};let c=new Map(a.map(({path:e,data:t})=>[e,t])),l=new Map;if(i.forEach(({action:e,file_path:t,previous_path:n,content:r})=>{e===`delete`?l.set(t,{state:`removed`}):e===`move`?(l.set(n,{state:`removed`}),l.set(t,r===void 0?{state:`present`}:{state:`written`,data:r})):l.set(t,{state:`written`,data:c.get(t)})}),!l.size)return{};let{commit:u,error:d}=await E(async()=>{try{return{commit:await tl(t,n)}}catch(e){return{error:e}}},e=>!e.error&&e.commit?.id!==r,{attempts:s?4:1,interval:ad});if(d)return{};let f=u?.id??null;if(!f||f===r)return{head:f};try{let{matched:e,existing:t}=await sd([...l].map(([e,{state:t,data:n}])=>({path:e,data:t===`written`?n:void 0})),{ref:f,repoPath:n});return[...l].every(([n,{state:r}])=>r===`written`?e.has(n):t.has(n)===(r===`present`))?{head:f,commit:{id:f,committed_date:u?.committed_date,parent_ids:u?.parent_ids}}:{head:f}}catch{return{head:f}}},ld=async({changes:e,landed:t,lastCommit:n})=>{let r=[],i=[],a=[];e.forEach(e=>{e.action===`delete`?i.push(e.path):e.action===`move`?a.push(e):r.push(e)});let o=r.map(({path:e,data:t=``},n)=>it({index:n,path:e,data:t},{encodeText:!1})),{queue:s,addedAgain:c}=ii(o,new Set([...i,...a.map(({previousPath:e})=>e)]));return{queue:s,addedAgain:c,getWriteActions:({index:e,contents:i})=>{let{action:a,path:o,data:s}=r[e],c=V(s)?`base64`:`text`,l={action:`create`,content:i,encoding:c,file_path:o};return t.has(o)?[{action:`delete`,file_path:o},l]:a===`update`?V(s)?[{action:`delete`,file_path:o,...n},l]:[{action:a,content:i,encoding:c,file_path:o,...n}]:[l]},lastActions:[...i.map(e=>({action:`delete`,file_path:e,...n})),...a.map(({path:e,previousPath:t,data:r})=>({action:`move`,...typeof r==`string`?{content:r,encoding:`text`}:{},file_path:e,previous_path:t,...n}))]}},ud=async({changes:e,landed:t,head:n,repoPath:r})=>{let i=e.filter(({action:e,path:n})=>(e===`create`||e===`update`)&&t.has(n));if(!i.length||!n)return new Set;try{return(await sd(i,{ref:n,repoPath:r})).matched}catch{return new Set}},dd=async(e,t)=>{let{id:n,committed_date:r}=await f(`/projects/${A(t)}/repository/commits/${e}`);return{id:n,committed_date:r}},H=async(e,t)=>{et(t,O);let n=t.branch?void 0:ui(),r=t.branch?dn.current:n,o=t.branch?B(t.branch):n,s=o?.branch??O.branch,{commitAuthor:l}=g.account??{},u=(t.branch?t.headOid:a.current)||void 0,d=u?{last_commit_id:u}:{},p=t.branch?new Set:id,ee=await ud({changes:e,landed:p,head:u,repoPath:o}),{queue:te,addedAgain:m,getWriteActions:h,lastActions:ne}=await ld({changes:e.filter(({path:e})=>!ee.has(e)),landed:p,lastCommit:d}),re=`/projects/${A(o)}/repository/commits`,ie=ut(c(e,t)),_=t.startBranch??(n&&!await M(s,n)?w(O):void 0),ae=r?{start_project:R.base}:{},v=ei({expectedHead:t.branch?void 0:u,startHead:n&&_?void 0:u,fetchBranchHead:()=>M(s,o),fetchLastCommit:P,isRefusal:e=>e?.cause?.status===400&&!C(e)}),y,oe=await ri({queue:te,payloadSize:rd,commitGroup:async({group:e,isLast:t,commitCount:n})=>{let{previousHead:r}=v;v.startCommit();let i=[...e,...t?m:[]],a=await ti(i,{encodeText:!1}),c=[...a.slice(0,e.length).flatMap(h),...t?[...ne,...a.slice(e.length).flatMap(h)]:[]];if(!c.length&&r)return dd(r,o);let u={branch:s,commit_message:ie,actions:c,...l?{author_name:l.name,author_email:l.email}:{}},d;y&&({commit:d}=await cd({ex:y,branch:s,repoPath:o,previousHead:r,actions:c,additions:i,recheck:!1}));try{d??=await v.sendCommit(async()=>await f(re,{method:`POST`,body:_&&!n?{...u,start_branch:_,...ae}:u,retryable:!0}),e=>cd({ex:e,branch:s,repoPath:o,previousHead:r,actions:c,additions:i}))}catch(e){throw C(e)&&(y=e),e}return y=void 0,v.recordCommit({sha:d.id,parentSha:d.parent_ids?.[0],commitCount:n}),t||e.forEach(({path:e})=>p.add(e)),d},isBranchUnmoved:v.isBranchUnmoved,onFailure:v.onFailure,isTemporaryFailure:e=>si(e)||C(e)&&!!v.previousHead,serviceLabel:O.label});p.clear(),n&&ll(!1);let{id:b,committed_date:se}=oe,ce=await i(e,async({action:e,path:t,previousSha:n,data:r})=>r===void 0?e===`move`&&n?[t,{sha:n}]:null:[t,{sha:await tr(r)}]);return{sha:b,date:new Date(se),parentSha:v.parentSha,files:Object.fromEntries(ce.filter(e=>!!e))}},ef=new Map,tf=async e=>{try{return await u(ef,e,async()=>{let{avatar_url:t}=await f(`/avatar?email=${encodeURIComponent(e)}&size=48`);return t||void 0})}catch{}},nf=async(e,t)=>{let n=S(O,t?.branch),r=t?.sha??n.branch,i=A(n),a=await ie(e,e=>f(`/projects/${i}/repository/commits?ref_name=${encodeURIComponent(r??``)}&path=${encodeURIComponent(e)}&per_page=${le}`),e=>({sha:e.id,message:e.title??``,body:ln(e.message),authorName:e.author_name,authorEmail:e.author_email,authorAvatarURL:void 0,date:new Date(e.committed_date)})),o=[...new Set(a.map(e=>e.authorEmail))].filter(e=>!!e),s=new Map;return await x(o,async e=>{s.set(e,await tf(e))}),a.forEach(e=>{e.authorAvatarURL=s.get(e.authorEmail)}),a},rf=100,af=6048e5,of={success:`ready`,pending:`pending`,running:`pending`,created:`pending`,preparing:`pending`,manual:`pending`,scheduled:`pending`,waiting_for_resource:`pending`,failed:`error`,canceled:`error`},sf={success:`ready`,created:`pending`,running:`pending`,blocked:`pending`,failed:`error`,canceled:`error`},cf=async()=>f(`/projects/${A()}/pipeline`,{method:`POST`,body:{ref:O.branch},responseType:`raw`}),lf=()=>rn(O.branch,e=>j(e)),uf=async e=>{let t=new Date(Date.now()-af).toISOString(),n=[...await f(`/projects/${A()}/deployments?order_by=updated_at&sort=desc&per_page=${rf}&updated_after=${encodeURIComponent(t)}`)??[]].reverse();Object.entries(e).forEach(([e,t])=>{b(t,n.filter(t=>t.sha===e),({status:e})=>sf[e],({environment:e,status:t,deployable:n})=>({name:e?.name??``,url:e?.external_url,source:`deployment`,waiting:t===`blocked`||n?.status===`manual`}))})},df=async(e,t)=>{let n=await f(`/projects/${A()}/repository/commits/${encodeURIComponent(e)}/statuses?per_page=${rf}`);b(t[e],n,({status:e})=>of[e],({name:e,status:t,target_url:n,description:r})=>({name:e??``,url:n,description:r,source:`status`,waiting:t===`manual`}))},ep=async(e,t)=>{await Promise.all([s(()=>uf(t)),x(e,e=>s(()=>df(e,t)))])},tp=async e=>de(e,{collect:ep,selfURL:O.repoURL}),np=`tree-cache`,rp=async({repository:e,roots:t,fetchTreeListing:n,cacheable:r,concurrency:a})=>{let o=di(e,np),s=await lt(o),c=new Map,l=new Map,u=new Set,d=[],f=!1,p=async({path:e,sha:t})=>t?(u.add(t),s.get(t)||(l.has(t)||l.set(t,n(e).then(e=>(r&&(e.trees.length||e.blobs.length)&&c.set(t,e),e))),l.get(t))):n(e);try{let e=t;for(;e.length;){let t=await i(e,p,{concurrency:a}),n=e;e=t.flatMap(({trees:e,blobs:t},r)=>{let{path:i}=n[r],a=or(i);return t.forEach(([e,t])=>{d.push({type:`blob`,path:`${a}${e}`,sha:t})}),e.map(([e,t])=>({path:`${a}${e}`,sha:t}))})}f=!0}finally{await ci(o,c,f?[...s.keys()].filter(e=>!u.has(e)):[])}return d},ip=`
  query($fullPath: ID!, $ref: String!, $path: String!, $cursor: String!) {
    project(fullPath: $fullPath) {
      repository {
        tree(ref: $ref, path: $path) {
          trees(after: $cursor) {
            nodes {
              name
              sha
            }
            pageInfo {
              endCursor
              hasNextPage
            }
          }
        }
      }
    }
  }
`,ap=`
  query($fullPath: ID!, $branch: String!, $paths: [String!]!) {
    project(fullPath: $fullPath) {
      repository {
        blobs(ref: $branch, paths: $paths) {
          nodes {
            path
            size
            rawTextBlob
          }
        }
      }
    }
  }
`,op=()=>A(T(O)),U=()=>{let e=T(O);return e===O?{}:{fullPath:`${e.owner}/${e.repo}`,branch:e.branch}},sp=e=>{let t=e?.split(`,`).find(e=>/;\s*rel="next"/.test(e))?.match(/<([^>]+)>/)?.[1],n=t?URL.parse(t)?.searchParams:void 0,r=n?.get(`page_token`),i=n?.get(`page`);return r?{page_token:r}:i?{page:i}:void 0},cp=async(e,t)=>{let n={trees:[],blobs:[]},r;for(;;){let i=new URLSearchParams({...e&&{path:e},ref:t,per_page:`100`,pagination:`keyset`,...r}),a=await f(`/projects/${op()}/repository/tree?${i}`,{responseType:`raw`});if(a.status===404&&!r||(await re(a,`Failed to list the files`),(await a.json()).forEach(({type:e,name:t,id:r})=>{e===`tree`?n.trees.push([t,r]):e===`blob`&&n.blobs.push([t,r])}),!(r=sp(a.headers.get(`Link`)))))return n}},{fetchDirSHA:lp,resetDirLookups:up}=us(O,async(e,t)=>{let{dirname:n=``,basename:r}=sr(t),i=``;for(;;){let{nodes:t=[],pageInfo:a}=(await m(ip,{ref:e,path:n,cursor:i,...U()})).project?.repository?.tree?.trees??{},o=t.find(({name:e})=>e===r)?.sha;if(o||!a?.hasNextPage)return o;i=a.endCursor}}),W=async(e,t)=>{let n=t??T(O).branch;return rp({repository:O,roots:(await i(e,async e=>e?{path:e,sha:await lp(n,e)}:{path:e})).filter(({path:e,sha:t})=>!e||t),fetchTreeListing:e=>cp(e,n),cacheable:!!t,concurrency:O.isSelfHosted?4:8})},dp=async e=>{let t=_(),n=ds();if(n){let{dirs:t,files:r}=n,[i,a]=await Promise.all([W(t.map(e=>h(e)),e),I(r.map(e=>h(e)),dl,{...U(),...e?{branch:e}:{}})]),o=[...i,...a.map(({path:e,oid:t})=>({type:`blob`,path:e,sha:t}))];if(o.length)return st(o)}return st(await W([t],e))},em=({fetchingFiles:e,blobs:t})=>Object.fromEntries(e.map(({path:e,sha:n,type:r})=>{let i=t[e]?.rawTextBlob??void 0;return[e,{sha:n,size:0,text:i,meta:i===void 0&&r!==`asset`?void 0:{}}]})),tm=async(e,t)=>{let n=nt(e.length),r=e.filter(({type:e})=>e!==`asset`).map(({path:e})=>e),i;try{i=await eu(r,ap,{...U(),...t?{branch:t}:{}}),await tu(i,{ref:t??T(O).branch,projectId:op()})}finally{n()}return em({fetchingFiles:e,blobs:i})},nm=()=>({repository:O,fetchDefaultBranchName:sl,fetchLastCommit:P,checkAccess:ee()?void 0:il,isOpenAuthoringConfigured:ru}),rm=async({lastCommit:e}={})=>{await dr({...nm(),initOpenAuthoring:nd,getBaseURLs:N,checkBranchAccess:al,lastCommit:e,fetchFileList:dp,fetchFileContents:tm})},im=async e=>{let{path:t,workflow:n}=e,r=S(O,n?.branch),{branch:i=``}=r,a=A(r);return f(L({projectId:a,path:t,ref:i,lfs:!0}),{responseType:`blob`})},am=(e,t,n=A())=>ar(L({projectId:n,path:e,ref:t}),{responseType:`text`}),om=async(e,{working:t=!1}={})=>ur({...nm(),working:t,fetchText:t=>am(e,t)}),sm=async(e,t,n)=>{let r=A(S(O,n?.branch));return i(t,t=>am(t,e,r))},cm=async e=>(await W([_()],e)).map(({path:e})=>e),lm=t(`https://status-api.hostedstatus.com/1.0/status/5b36dc6502d06804c08349f7`,({result:{status_overall:{status_code:e}}})=>e===100?`none`:[200,300,400].includes(e)?`minor`:[500,600].includes(e)?`major`:void 0),G=e=>`/projects/${A()}/merge_requests/${e}`,K={mergeRequests:100,files:100,branches:100,authoredMergeRequests:100},q=ro({regex:/^\s*(?:\[draft\]|\(draft\)|draft:)\s*/i,prefix:`Draft: `}),um=e=>la({login:e?.username,name:e?.name,id:e?.id}),J=(e,t)=>({number:e.iid,nodeId:String(e.id),title:q.strip(e.title),url:e.web_url,branch:e.source_branch,headSHA:e.sha,status:t,createdDate:new Date(e.created_at),updatedDate:new Date(e.updated_at),author:um(e.author),files:[],canMerge:typeof e.user?.can_merge==`boolean`?e.user.can_merge:void 0,description:e.description??``}),dm=e=>{if(e.source_project_id!==e.target_project_id||e.target_branch!==w(O))return;let t=oa(e.labels??[]);if(t)return J(e,t)},eh=e=>({path:e.deleted_file?e.old_path:e.new_path,sha:``,size:0,deleted:!!e.deleted_file,previousPath:e.renamed_file?e.old_path:void 0}),Y=e=>{let{branch:t,...n}=B(e);return M(t,n)},th=async e=>{let{number:t,branch:n,headSHA:r}=e,i=`/projects/${A()}`,a=rs(),o=r&&`${r} ${w(O)}`,s=t,c=a.restoreFileList(s,o,is),[l,u]=await Promise.all([Y(n),c?void 0:ao(`${G(t)}/diffs?per_page=${K.files}`,K.files)]);if(!l||l===r||e.fork){e.files=c??u.map(eh),!c&&l===r&&e.files.length&&a.rememberFileList(s,o,e.files);return}let{diffs:d=[]}=await f(`${i}/repository/compare?from=${encodeURIComponent(w(O))}&to=${encodeURIComponent(l)}&straight=false`);Object.assign(e,{headSHA:l,files:d.map(eh)})},nh=`
  query($fullPath: ID!, $branch: String!, $paths: [String!]!) {
    project(fullPath: $fullPath) {
      repository {
        blobs(ref: $branch, paths: $paths) {
          nodes {
            path
            oid
            size
            rawTextBlob
          }
        }
      }
    }
  }
`,rh=`
  query($fullPath: ID!, $iids: [String!]) {
    project(fullPath: $fullPath) {
      mergeRequests(iids: $iids, first: 100) {
        nodes {
          iid
          userPermissions {
            canMerge
          }
        }
      }
    }
  }
`,ih=async e=>{let t=new Map(e.map(e=>[String(e.number),e])),n=tt([...t.keys()],K.mergeRequests);await x(n,async e=>{try{(await m(rh,{iids:e})).project?.mergeRequests?.nodes.forEach(({iid:e,userPermissions:n})=>{let r=t.get(String(e));r&&typeof n?.canMerge==`boolean`&&(r.canMerge=n.canMerge)})}catch{}})},ah=async e=>{let t=rs(),n=e.files.filter(n=>!n.deleted&&!t.restoreFile(e,n));if(!n.length)return;let r=z(),{owner:i,repo:a}=r,o=e.headSHA??e.branch,s=await eu(n.map(({path:e})=>e),nh,{fullPath:`${i}/${a}`,branch:o});await tu(s,{ref:o,projectId:A(r)}),n.forEach(n=>{let r=Object.hasOwn(s,n.path)?s[n.path]:void 0;r?Object.assign(n,{sha:r.oid,size:Number(r.size)||0,text:r.rawTextBlob??void 0}):n.deleted=!0,t.rememberFile(e,n)})},oh=(e,t)=>{let n=t?.fullPath??``,r=n.lastIndexOf(`/`);if(!(e.source_project_id===e.target_project_id||e.target_branch!==w(O)||r<1))return ia({owner:n.slice(0,r),repo:n.slice(r+1),headBranch:e.source_branch,editable:!!t?.allowCollaboration,draft:!!e.draft,labels:e.labels??[]},({status:t})=>J(e,t))},sh=`
  query($fullPath: ID!, $iids: [String!]) {
    project(fullPath: $fullPath) {
      mergeRequests(iids: $iids, first: 100) {
        nodes {
          iid
          allowCollaboration
          sourceProject {
            fullPath
          }
        }
      }
    }
  }
`,ch=async()=>{let e=(await f(`/projects/${A()}/merge_requests?state=opened&order_by=updated_at&per_page=${K.mergeRequests}&target_branch=${encodeURIComponent(w(O))}`)).filter(e=>e.source_project_id!==e.target_project_id);if(!e.length)return[];let t=await m(sh,{iids:e.map(({iid:e})=>String(e))}),n=new Map((t.project?.mergeRequests?.nodes??[]).map(({iid:e,allowCollaboration:t,sourceProject:n})=>[String(e),{fullPath:n?.fullPath,allowCollaboration:t}]));return e.map(e=>oh(e,n.get(String(e.iid)))).filter(Boolean)},lh=async()=>{let e=new Map,[t]=await Promise.all([ru()?ch():[],x(ra(),async t=>{(await f(`/projects/${A()}/merge_requests?state=opened&order_by=updated_at&per_page=${K.mergeRequests}&labels=${encodeURIComponent(t)}`)).forEach(t=>{let n=dm(t);n&&e.set(t.iid,n)})})]);t.forEach(t=>{e.set(t.number,t)});let n=[...e.values()].sort((e,t)=>t.updatedDate.getTime()-e.updatedDate.getTime());return await Promise.all([ih(n.filter(({fork:e})=>!e)),x(n.filter(e=>!as(e)),async e=>{await th(e),uo()||await ah(e)})]),n},X=async e=>{await os({branch:e,path:j(e,z()),goneStatuses:[404]})},uh=async({branch:e,title:t,status:n,description:r})=>{let i=n===`draft`,a=dn.current;return{...J(await f(`/projects/${A(a)}/merge_requests`,{method:`POST`,body:{title:q.format(t,i),source_branch:e,target_branch:w(O),description:r,remove_source_branch:!0,...a?{target_project_id:R.base,allow_collaboration:!0}:{labels:ns(n)}}}),n),title:t,branch:e,description:r}},dh=async(e,t=e=>e.source_project_id===e.target_project_id)=>(await f(`/projects/${A()}/merge_requests?state=opened&source_branch=${encodeURIComponent(e)}&per_page=${K.mergeRequests}`)).filter(t),Z=async e=>await f(G(e.number)),eg=async(e,t)=>{let n=t((await Z(e)).description??``);return await f(G(e.number),{method:`PUT`,body:{description:n}}),n},tg=100,ng=30,rg=async({number:e})=>{let t=G(e),[n,{results:r,complete:i}]=await Promise.all([f(t),(e=>ce(t=>f(`${e}/commits?per_page=${tg}&page=${t}`),{pageSize:1,maxPages:ng,delay:0}))(t)]);return{headSHA:n.sha,commits:r.map(e=>ca({sha:e.id,authorName:e.author_name,authorEmail:e.author_email,message:e.message})),complete:sa(n.target_branch,O)&&i}},ig=`<!-- sveltia-cms:review `,ag=[`Developer`,`Maintainer`,`Owner`],og=30,sg=[`UNREVIEWED`,`REVIEW_STARTED`,`UNAPPROVED`,`REVIEW_FAILED`],cg=20,lg=20,ug=100,dg=`id username name avatarUrl`,e_=`
  id
  body
  url
  createdAt
  system
  internal
  maxAccessLevelOfAuthor
  author {
    ${dg}
    bot
  }
  lastEditedBy {
    username
  }
`,t_=`
  iid
  author {
    username
  }
  approvedBy {
    nodes {
      ${dg}
      bot
    }
  }
  reviewers {
    nodes {
      ${dg}
      mergeRequestInteraction {
        reviewState
      }
    }
  }
`,n_=`
  query($fullPath: ID!, $iids: [String!]) {
    project(fullPath: $fullPath) {
      visibility
      mergeRequests(iids: $iids, first: ${cg}) {
        nodes {
          ${t_}
          updatedAt
          notes(filter: ONLY_COMMENTS, last: 30) {
            pageInfo {
              hasPreviousPage
              startCursor
            }
            nodes {
              ${e_}
            }
          }
        }
      }
    }
  }
`,r_=`
  query($fullPath: ID!, $iid: String!, $cursor: String) {
    project(fullPath: $fullPath) {
      mergeRequest(iid: $iid) {
        notes(filter: ONLY_COMMENTS, last: 100, before: $cursor) {
          pageInfo {
            hasPreviousPage
            startCursor
          }
          nodes {
            ${e_}
          }
        }
      }
    }
  }
`,i_=`
  query($fullPath: ID!, $iid: String!, $cursor: String) {
    project(fullPath: $fullPath) {
      visibility
      mergeRequest(iid: $iid) {
        ${t_}
        discussions(last: 50, before: $cursor) {
          pageInfo {
            hasPreviousPage
            startCursor
          }
          nodes {
            id
            resolvable
            resolved
            userPermissions {
              resolveNote
            }
            notes {
              nodes {
                ${e_}
                position {
                  filePath
                  newPath
                  newLine
                }
              }
            }
          }
        }
      }
    }
  }
`,a_=`
  query($fullPath: ID!, $iid: String!) {
    project(fullPath: $fullPath) {
      mergeRequest(iid: $iid) {
        allowsMultipleReviewers
        reviewers {
          nodes {
            id
          }
        }
      }
    }
  }
`,o_=`
  mutation($fullPath: ID!, $iid: String!) {
    mergeRequestRequestChanges(input: { projectPath: $fullPath, iid: $iid }) {
      errors
    }
  }
`,Q=e=>e.slice(e.lastIndexOf(`/`)+1),s_=e=>{if(!e)return;let{id:t,username:n,name:r,avatarUrl:i}=e;return{login:n,name:r||n,avatarURL:i?new URL(i,O.repoURL).href:void 0,id:Number(Q(t))}},$=(e,t)=>{let{id:n,body:r,url:i,createdAt:a,maxAccessLevelOfAuthor:o,lastEditedBy:s}=e,c=s_(e.author);return{id:Q(n),author:c,trusted:!!c&&c.login===t||ag.includes(o),isBot:!!e.author?.bot,edited:!!s&&(!!e.author?.bot||s.username!==c?.login),body:r,date:new Date(a),url:i}},c_=e=>!e.system&&!e.internal,l_=e=>e.body.startsWith(ig),u_=(e,t)=>{let n=e.reviewers?.nodes??[],r=(e.approvedBy?.nodes??[]).filter(({username:t,bot:n})=>t!==e.author?.username&&!(n&&ee())),i=(e,t,n)=>({id:`${e}-${t.username}`,author:s_(t),verdict:n,trusted:!0,body:``});return{reviews:[...r.map(e=>i(`approval`,e,`approved`)),...n.filter(e=>e.mergeRequestInteraction?.reviewState===`REQUESTED_CHANGES`).map(e=>i(`changes`,e,`changes_requested`)),...t],requestedReviewers:n.filter(e=>sg.includes(e.mergeRequestInteraction?.reviewState)).map(e=>s_(e))}},d_=e=>e?.visibility?e.visibility===`public`:void 0,e1=async({iid:e,updatedAt:t,notes:n})=>{let{nodes:r=[],pageInfo:i}=n??{};return i?.hasPreviousPage?[...await oo({number:Number(e),key:`${t} ${i.startCursor}`,updatedDate:new Date(t),read:()=>ea({pageInfo:i},async t=>{let{project:n}=await m(r_,{iid:e,cursor:t});return n.mergeRequest.notes})}),...r]:r},t1=async e=>{let t=new Map,n=e.flatMap(({number:e})=>e?[String(e)]:[]),r=async(e,n)=>{try{let r=(await e1(e)).filter(e=>c_(e)&&l_(e)).map(t=>$(t,e.author?.username));t.set(Number(e.iid),{...u_(e,r),isPublic:n})}catch{}};return await x(tt(n,cg),async e=>{try{let t=await m(n_,{iids:e}),n=t?.project?.mergeRequests?.nodes??[];await x(n,e=>r(e,d_(t.project)))}catch{}}),t},n1=async e=>{let t={},n=await cn(async n=>{let r=await m(i_,{iid:e,cursor:n});if(!r?.project?.mergeRequest)throw Error(`The merge request reviews couldn’t be loaded.`);return t=r.project,t.mergeRequest.discussions},{maxPages:lg});return{mergeRequest:t.mergeRequest,discussions:n,isPublic:d_(t)}},r1=async e=>{co(e.number);let{mergeRequest:t,discussions:n,isPublic:r}=await n1(String(e.number)),i=t.author?.username,a=[],o=[],s=[];n.forEach(e=>{let t=e.notes.nodes.filter(c_);if(!t.length)return;let[n]=t,{position:r}=n;if(l_(n))a.push($(n,i)),t.shift();else if(!r&&!e.resolvable&&t.length===1){o.push($(n,i));return}t.length&&s.push({id:Q(e.id),path:r?.newPath??r?.filePath,line:r?.newLine??void 0,resolved:e.resolved,canReply:!0,canResolve:e.resolvable&&!!e.userPermissions?.resolveNote,comments:t.map(e=>$(e,i))})});let{reviews:c,requestedReviewers:l}=u_(t,a);return{reviews:c,comments:o,threads:s,requestedReviewers:l,isPublic:r}},i1=e=>e.replace(/^(\r*)\//gm,`$1​/`),a1=D(async(e,t)=>{await f(`${G(e.number)}/notes`,{method:`POST`,body:{body:i1(t)}})}),o1=async e=>{let{user_has_approved:t,user_can_approve:n}=await f(`${e}/approvals`);return{hasApproved:t,canApprove:n}},s1=D(async e=>{let t=G(e.number);(await o1(t)).hasApproved&&await f(`${t}/unapprove`,{method:`POST`})}),c1=async(e,{verdict:t,body:n})=>{let r=t===`changes_requested`;if(r&&await s1(e),await a1(e,n),r)try{await m(o_,{iid:String(e.number)})}catch{}},l1=D(async(e,t,n)=>{await f(`${G(e.number)}/discussions/${encodeURIComponent(t)}/notes`,{method:`POST`,body:{body:i1(n)}})}),u1=D(async(e,t,n)=>{await f(`${G(e.number)}/discussions/${encodeURIComponent(t)}`,{method:`PUT`,body:{resolved:n}})}),d1=async e=>{let t=await ao(`/projects/${A()}/members/all?per_page=${ug}`,ug),n=new Map;return t.forEach(t=>{let{id:r,username:i,name:a,state:o,access_level:s,avatar_url:c}=t;o===`active`&&s>=og&&i!==e.author?.login&&n.set(r,{login:i,name:a||i,avatarURL:c||void 0,id:r})}),[...n.values()]},e0=D(async(e,t,n)=>{let r=Number(t.id),i=(await m(a_,{iid:String(e.number)}))?.project?.mergeRequest;if(!r||!i)throw Error(`The reviewers couldn’t be changed.`);let a=i.reviewers.nodes.map(({id:e})=>Number(Q(e)));if(a.includes(r)===n)return;if(n&&a.length&&!i.allowsMultipleReviewers)throw Error(`This merge request can only have one reviewer, and it already has one. Remove that reviewer first.`);let o=a.filter(e=>e!==r),s=n?[...o,r]:o,{reviewers:c=[]}=await f(G(e.number),{method:`PUT`,body:{reviewer_ids:s.length?s:[0]}}),l=new Set(c.map(({id:e})=>e));if(l.has(r)!==n||o.some(e=>!l.has(e)))throw Error(`GitLab didn’t change the reviewers as requested.`)}),t0=async()=>{let e=sn(),t=await f(`/projects/${A(z())}/repository/branches?search=${encodeURIComponent(`^${e}`)}&per_page=${K.branches}`);return no(t.length,K.branches),t},n0=e=>e.source_project_id===R.fork&&e.target_branch===w(O),r0=e=>n0(e)&&g.account?.id!==void 0&&e.author?.id===g.account.id,i0=async e=>{let t=new Map;if(!e.length)return t;let n=new Set(e);return(await f(`/projects/${A()}/merge_requests?state=all&order_by=created_at&sort=desc&author_id=${g.account?.id}&per_page=${K.authoredMergeRequests}`)).forEach(e=>{r0(e)&&n.has(e.source_branch)&&!t.has(e.source_branch)&&t.set(e.source_branch,e)}),t},a0=(e,t)=>{let{name:n,commit:r}=e,{id:i,message:a,committed_date:o,author_name:s,author_email:c}=r??{};return to({branch:n,headSHA:i,message:a,committedDate:o,author:s&&{name:s,email:c??``}||void 0,request:t&&{merged:t.state===`merged`,open:t.state===`opened`,draft:t.draft,number:t.iid,nodeId:String(t.id),title:t.title,url:t.web_url,createdAt:t.created_at,updatedAt:t.updated_at,author:um(t.author)},getTitle:e=>q.strip(e?.title??a??``)})},o0=async e=>{let t=w(O),{diffs:n=[]}=await f(`/projects/${A(z())}/repository/compare?from=${encodeURIComponent(t)}&to=${encodeURIComponent(e.branch)}&from_project_id=${R.base}`);e.files=n.map(eh)},s0=async()=>{let e=await t0(),t=await i0(e.map(({name:e})=>e)),n=await ls(e,e=>{let n=t.get(e.name);return{branch:e.name,headSHA:e.commit?.id,merged:n?.state===`merged`,mergedHeadSHA:n?.sha}},e=>a0(e,t.get(e.name)),X);await x(n,o0);let r=n.filter(({files:e})=>e.length);return uo()||await x(r,ah),r},c0=({status:e,title:t,state:n,draft:r})=>e===`draft`?n===`opened`&&!r?{title:q.format(t,!0)}:{}:{...n===`closed`?{state_event:`reopen`}:{},...r?{title:t}:{}},l0=async(e,t)=>{Object.keys(t).length&&await f(G(e),{method:`PUT`,body:t})},u0=409,d0=async e=>ua(e,{createRequest:uh,existsStatus:u0,fetchOpenRequest:async e=>(await dh(e,n0))[0],isEntryRequest:r0,getReference:e=>`!${e.iid}`,inUseMessage:`The workflow branch is in use by another merge request.`,adoptRequest:async t=>{let{branch:n,title:r,status:i}=e;return await l0(t.iid,c0({status:i,title:r,state:t.state,draft:t.draft})),{...J(t,i),title:r,branch:n}}}),ev=async e=>{let t=await Z(e);return{merged:t.state===`merged`,isEntryRequest:r0(t),getMergedSHA:async()=>t.sha,state:t.state,draft:t.draft}},tv=async({pullRequest:{number:e,title:t},status:n,state:r,draft:i})=>{await l0(e,c0({status:n,title:t,state:r,draft:i}))},nv=async(e,t)=>eo({pullRequest:e,status:t,requestKey:`number`,createRequest:d0,fetchRequest:ev,applyStatus:tv,fetchBranchHead:Y,deleteBranch:X}),rv=[`preparing`,`unchecked`,`checking`,`approvals_syncing`],iv=r,av=[...rv,`ci_still_running`,`mergeable`],ov=r,sv=async()=>es({fetchLabelled:lh,fetchFork:s0}),cv=async(e,t)=>{let{branch:n=``}=t,r=w(O);return so({branch:n,branchExistsStatus:400,commitFromStart:()=>H(e,{...t,startBranch:r}),commitOnBranch:()=>H(e,t),findOpenPullRequest:async()=>{let[e]=await dh(n);return e?`!${e.iid}`:void 0},inUseMessage:`The workflow branch is in use by another merge request.`,deleteBranch:X})},lv=async(e,t,n)=>{let{branch:r=``}=t,i=await ts({branch:r,headSHA:n.headSHA,fetchBranchHead:Y,getBranchRepository:B});try{return await H(e,{...t,headOid:i})}catch(e){if(e.cause?.status===400&&!C(e)){let e=await Y(r).catch(()=>void 0);e&&await l(i,async()=>({hash:e}))}throw e}},uv=async(e,t)=>{if(ue.current)return nv(e,t);let n=ns(t),r=t===`draft`,i=q.format(e.title,r);return await f(G(e.number),{method:`PUT`,body:{title:i,add_labels:n,remove_labels:ra().filter(e=>e!==n).join(`,`)}}),{...e,status:t,updatedDate:new Date}},dv=async(e,t)=>{let n=G(e.number),{hasApproved:r,canApprove:i}=await o1(n);!r&&i!==!1&&await f(`${n}/approve`,{method:`POST`,body:{sha:e.headSHA}}),t&&await a1(e,t)},ey=async e=>na(e,{commitToNewBranch:cv,commitToExistingBranch:lv,createPullRequest:uh,updateDescription:eg}),ty=1e3,ny=async e=>{let{item:t,branchHead:n}=await(e=>E(async()=>{let t=await Z(e),{sha:n,target_branch:r,source_project_id:i,target_project_id:a}=t;return!n||r!==w(O)||i!==a?{item:t,branchHead:void 0}:{item:t,branchHead:await Y(e.branch)??n}},({item:t,branchHead:n})=>n===void 0||n===t.sha||n!==e.headSHA,ov))(e);if(!n)return{headSHA:t.sha,onConfiguredBranches:!1,files:[],complete:!1};let r=ss(e,n);if(r)return r;let{diffs:i=[]}=await f(`/projects/${A()}/repository/compare?from=${encodeURIComponent(w(O))}&to=${encodeURIComponent(n)}&straight=false`),a=t.sha===n?t.changes_count:void 0,o=a==null?void 0:`${a}`,s=o===void 0?i.length<ty:!o.endsWith(`+`)&&i.length>=Number(o);return{headSHA:n,onConfiguredBranches:!0,files:i.map(e=>({path:e.new_path,status:e.new_file?`added`:e.deleted_file?`removed`:e.renamed_file?`renamed`:`modified`,previousPath:e.renamed_file?e.old_path:void 0,mode:e.deleted_file?void 0:e.b_mode})),complete:s}},ry=async({headSHA:e,paths:t})=>{let[n,r]=await Promise.all([w(O),e].map(async e=>{let n=await I(t,dl,{branch:e});return new Map(n.map(({path:e,oid:t})=>[e,t]))}));return t.filter(e=>n.get(e)===r.get(e))},iy=async({pullRequest:e,path:t,body:n,refusal:r})=>{let{state:i,status:a}=await(e=>E(async()=>{let{state:t,detailed_merge_status:n}=await Z(e);return{state:t,status:n}},({status:e})=>!rv.includes(e),iv))(e);if(i===`merged`)return!0;if(a===`mergeable`)return await f(t,{method:`PUT`,body:n}),!0;if(a!==`ci_still_running`)throw r;return await f(t,{method:`PUT`,body:{...n,auto_merge:!0,merge_when_pipeline_succeeds:!0}}),await(e=>lo({read:()=>Z(e),check:e=>{if(!e)return{};let{state:t,merge_when_pipeline_succeeds:n,detailed_merge_status:r}=e,i=t===`opened`&&!!n;return{merged:t===`merged`,failure:t===`locked`||i&&av.includes(r)?void 0:`${t}, ${r}, auto-merge ${n?`on`:`off`}`,armed:i}},cancel:()=>f(`${G(e.number)}/cancel_merge_when_pipeline_succeeds`,{method:`POST`}),label:`merge request !${e.number}`}))(e),!1},ay={fetchPullRequests:sv,savePullRequest:ey,updateStatus:uv,approve:dv,withdrawApproval:s1,fetchBranchHead:Y,fetchMergeState:ny,fetchUnchangedPaths:ry,fetchPullRequestCommits:rg,publish:async e=>{aa();let t=da(),n=`${G(e.number)}/merge`,r={squash:t,should_remove_source_branch:!0,...e.headSHA?{sha:e.headSHA}:{},...t?{squash_commit_message:e.title}:{merge_commit_message:e.title}},i=!0;try{await f(n,{method:`PUT`,body:r})}catch(t){if(t.cause?.status!==405)throw t;i=await iy({pullRequest:e,path:n,body:r,refusal:t})}i&&await X(e.branch)},discard:e=>cs(O,e,{deleteBranch:X,closeRequest:e=>f(G(e),{method:`PUT`,body:{state_event:`close`}})}),createBranch:async e=>{ue.current||await f(`/projects/${A()}/repository/branches`,{method:`POST`,body:{branch:e,ref:w(O)}})},openRequest:io(uh),deleteBranch:X,fetchReviewStates:t1,fetchReviewActivity:r1,submitReview:c1,addReviewComment:a1,replyToThread:l1,resolveThread:u1,fetchReviewerCandidates:d1,setReviewerRequest:e0},oy=`v1/auth/authorize`,sy={isGit:!0,name:tc,label:nc,repository:O,statusDashboardURL:`https://status.gitlab.com/`,movesFilesWithoutData:!0,checkStatus:lm,init:()=>{let{backend:e}=tn.current??{};if(e?.name!==`gitlab`)return;let{repo:t,branch:n,auth_type:r=``,base_url:i=r===`pkce`?oc:ic,auth_endpoint:a=r===`pkce`?sc:ac,app_id:o=``,api_root:s=rc,graphql_api_root:c=s.replace(/\/api\/.+$/,`/api/graphql`),include_credentials:l=!1}=e,{owner:u,repo:d}=k(t),f=`${u}/${d}`;return rr(O,{service:tc,label:nc,owner:u,repo:d,branch:n,restApiRoot:s,defaultApiRoot:rc,getTokenPageURL:lc,getBaseURLs:N,authRoot:i,authPath:r===`additions`?oy:a,tokenPath:`/token`,api:{clientId:o,authScope:`api`,authScheme:`Bearer`,restBaseURL:ir(s),graphqlBaseURL:ir(c),includeCredentials:l},queryVars:{fullPath:f,branch:n}}),O},signIn:uc,signOut:dc,fetchFiles:rm,fetchLastCommit:P,fetchBlob:im,fetchFilePaths:cm,fetchFileText:om,fetchDirSHA:lp,commitChanges:H,fetchFileCommits:nf,fetchFilesAtCommit:sm,triggerDeployment:cf,fetchBranchHeadSHA:lf,fetchBranches:ul,fetchDefaultBranchName:sl,fetchDeployments:tp,workflow:ay};e(ec);export{sy as gitlab};
//# sourceMappingURL=gitlab.js.map