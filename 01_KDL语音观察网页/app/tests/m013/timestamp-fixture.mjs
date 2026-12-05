import { fixture } from './helpers.mjs';

// Synthetic sine tone only. Change one WebM block's timestamp, leaving every
// encoded Opus packet intact, to reproduce an output-muxer timestamp rejection.
export function repeatedTimestampFixture(seconds=1.2) {
  const original=fixture('webm',seconds),bytes=Buffer.from(original),blocks=[];
  function vint(at,id=false){let length=1;while(length<=8&&!(bytes[at]&(1<<(8-length))))length++;
    if(length>8||at+length>bytes.length)throw Error('INVALID_SYNTHETIC_EBML');
    let value=id?bytes[at]:bytes[at]&((1<<(8-length))-1);
    for(let i=1;i<length;i++)value=value*256+bytes[at+i];
    return {length,value,unknown:!id&&value===2**(7*length)-1};
  }
  function walk(start,end){let pos=start;while(pos<end){const id=vint(pos,true),size=vint(pos+id.length),payload=pos+id.length+size.length,last=size.unknown?end:payload+size.value;
    if(last>end||last<=pos)throw Error('INVALID_SYNTHETIC_EBML');
    if([0x18538067,0x1f43b675,0xa0].includes(id.value))walk(payload,last);
    else if([0xa3,0xa1].includes(id.value))blocks.push(payload+vint(payload).length);
    pos=last;
  }}
  walk(0,bytes.length);if(blocks.length<4)throw Error('SYNTHETIC_BLOCKS_MISSING');
  bytes.writeInt16BE(0,blocks[2]);
  return {original,bytes,changedOffsets:[blocks[2],blocks[2]+1]};
}
