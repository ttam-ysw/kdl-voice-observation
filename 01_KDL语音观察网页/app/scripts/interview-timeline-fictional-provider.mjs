// Only installed by --verify-nuxt-interview in a fresh temporary database.
// Synthetic microphone + deterministic fictional ASR; never reads cloud keys.
export function timelineFictionalProvider(){
  return {authorization:{id:'fictional-timeline-ui',approvalRef:'isolated-browser-test-only',expiresAt:'2027-01-01T00:00:00Z'},limits:{audioMs:3600000,voiceprintRequests:0},matchThreshold:.8,matchMargin:.1,allowStitchedSamples:false,isv:{available:false},
    realtime:{available:true,async openStream(input){let samples=0,first=false,second=false,noiseFirst=false,noiseBetween=false;
      return {async sendPcm(bytes){samples+=bytes.length/2;const ms=samples/16;
        if(ms>=200&&!noiseFirst){noiseFirst=true;await input.onEvent({type:'transcript',final:true,segmentId:'fictional-noise-first',turns:[{speakerKey:input.connectionId+':role:3',text:'。',startMs:null,endMs:null}]});}
        if(ms<3200)await input.onEvent({type:'transcript',final:false,text:'。'});
        if(ms>=3200&&!first){first=true;await input.onEvent({type:'transcript',final:true,segmentId:'fictional-question',turns:[{speakerKey:input.connectionId+':role:1',text:'刚才你们是怎么配合的？',startMs:0,endMs:1000}]});}
        if(ms>=3600&&!noiseBetween){noiseBetween=true;await input.onEvent({type:'transcript',final:true,segmentId:'fictional-noise-between',turns:[{speakerKey:input.connectionId+':role:4',text:'？',startMs:null,endMs:null}]});}
        if(ms>=4400&&!second){second=true;await input.onEvent({type:'transcript',final:true,segmentId:'fictional-answer',turns:[{speakerKey:input.connectionId+':role:2',text:'我先传给小宇，再跑到空位接球。',startMs:1200,endMs:2200}]});}
        if(ms>=4600)await input.onEvent({type:'transcript',final:false,text:'后来我们又试了一次'});
      },async finish(){},close(){}};
    }}};
}
