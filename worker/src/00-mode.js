// One deployment is either staging (synthetic records) or production (real records). SCHOOL_MODE is set in wrangler.jsonc
// and never changes while the Worker runs. Anything other than "production" is treated as staging.
let productionMode=false;
const useMode=env=>{productionMode=env.SCHOOL_MODE==='production'};
const demoFlag=()=>productionMode?0:1,modeName=()=>productionMode?'production':'authenticated synthetic staging';
