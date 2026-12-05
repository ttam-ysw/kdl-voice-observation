import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { build } from '../../../app/node_modules/vite/dist/node/index.js';
import vue from '../../../app/node_modules/@vitejs/plugin-vue/dist/index.mjs';
const local = name => fileURLToPath(new URL(name, import.meta.url));
await build({
  configFile:false, root:local('./'), plugins:[{
    name:'in-memory-interview-store',enforce:'pre',
    resolveId(id,from){if(id==='../stores/local-interviews.ts'&&from?.includes('LocalInterview.vue'))return local('interview-fixture.js').replaceAll('\\','/')},
  },vue()],
  resolve:{alias:{vue:local('../../../app/node_modules/vue/dist/vue.runtime.esm-bundler.js')}},
  define:{'process.env.NODE_ENV':'"production"'},
  build:{outDir:local('interactive'), emptyOutDir:false, copyPublicDir:false,
    lib:{entry:local('card-entry.js'),name:'KdlDemoCards',formats:['iife'],fileName:()=>'cards.js',cssFileName:'card-component'}},
});
const css=await readFile(local('../../../app/frontend/online-classroom.css'),'utf8');
const lines=css.split(/\r?\n/).filter(line=>/^\.(online-student-toolbar|online-student-fan|online-student-deck |online-classroom-hub \.online-student-deck )|^@media.*\.online-student-deck /.test(line));
await writeFile(local('interactive/deck.css'),lines.join('\n'));
