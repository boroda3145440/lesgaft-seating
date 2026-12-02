import {seal,unseal} from './crypto.mjs?v=3';

const eventFormat='seating-events-v3';
// An older editor authenticates with box.format verbatim. It must fail closed
// instead of reading this envelope and discarding the banquet on its next save.
const eventContext='seating-events-v3/shared-state';
export function readState(key,box){
 return box?unseal(key,box,box.format===eventFormat?eventContext:box.format||''):{};
}
export async function writeState(key,data,concertFormat){
 const format=data.banquet?eventFormat:concertFormat;
 const box=await seal(key,data,data.banquet?eventContext:format);
 if(format)box.format=format;
 return box;
}
