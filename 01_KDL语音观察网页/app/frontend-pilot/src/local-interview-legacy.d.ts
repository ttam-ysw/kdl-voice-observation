declare module '*interview-store.mjs' {export function openInterviewStore(options:{scope:string}):Promise<import('./local-interview.ts').LocalInterviewStorage>;}
declare module '*interview-session.mjs' {export function createInterviewSession(options:{id:string;classId:string;observerId:string;document?:import('./local-interview.ts').LocalInterviewDocument}):import('./local-interview.ts').LocalInterviewSession;}
declare module '*interview-recorder.js' {export function createInterviewRecorder(options:{store:import('./local-interview.ts').LocalInterviewStorage;sessionId:string}):import('./local-interview.ts').LocalInterviewRecorder;}
declare module '*interview-document.mjs' {
  export const BASE_INTERVIEW_QUESTIONS: {id:string;question:string;indicatorIds:string[]}[];
 export function emptyInterviewDocument(outline?:string[]):import('./local-interview.ts').LocalInterviewDocument;
 export function interviewOutline(indicators?:string[]):string[];
 export function manualInterviewTurn(input:{id:string;text:string;speakerLabel:string;chunkIds:string[]}):Promise<import('./local-interview.ts').LocalInterviewTurn>;
 export function appendInterviewTurn(doc:import('./local-interview.ts').LocalInterviewDocument,turn:import('./local-interview.ts').LocalInterviewTurn):import('./local-interview.ts').LocalInterviewDocument;
 export function prepareInterviewTextRevision(turn:import('./local-interview.ts').LocalInterviewTurn,text:string):Promise<{turnId:string;expectedVersion:number;source:import('./evidence.ts').EvidenceSource}>;
 export function applyInterviewTextRevision(doc:import('./local-interview.ts').LocalInterviewDocument,revision:{turnId:string;expectedVersion:number;source:import('./evidence.ts').EvidenceSource},actor:string):import('./local-interview.ts').LocalInterviewDocument;
 export function bindInterviewSpeaker(doc:import('./local-interview.ts').LocalInterviewDocument,options:{turnIds:string[];identity:import('./local-interview.ts').LocalInterviewIdentity|null;actor:string;futureLabel:string|null}):import('./local-interview.ts').LocalInterviewDocument;
 export function pendingInterviewSpeakers(doc:import('./local-interview.ts').LocalInterviewDocument,options:{ended:boolean}):{speakerLabel:string;turns:import('./local-interview.ts').LocalInterviewTurn[];eligible:boolean;prompt:boolean}[];
 export function saveInterviewEvidence(doc:import('./local-interview.ts').LocalInterviewDocument,options:{turnId:string;start:number;end:number;subjectIds:string[];indicatorIds:string[];sourceType:string;audio:import('./evidence.ts').EvidenceAudio|null;students:{id:string;name:string}[];durationMs:number;actor:string}):import('./local-interview.ts').LocalInterviewDocument;
 export function interviewAudioSlices(segments:import('./local-interview.ts').LocalInterviewSegment[],range:import('./evidence.ts').EvidenceAudio|null,paddingMs?:number):{segmentId:string;startMs:number;endMs:number}[];
}
declare module '*zip-archive.mjs' {export function createStoredZip(files:{name:string;bytes:Uint8Array}[],options:{timestamp:string}):Uint8Array;}

declare module '*interview-motion.js' {export function mountInterviewMotion(options:{dialog:HTMLDialogElement;body:HTMLElement;trigger:HTMLElement;shell:HTMLElement}):{close():Promise<void>;destroy():void};}
