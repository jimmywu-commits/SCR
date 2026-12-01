// No dependency install required: node scripts/build.cjs
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const files=['shadow-engine.js','ground-shadow.js','pixel-editor.js','image-kit.js'];
const banner='/*! BN Image Kit 1.0.0 | 2026-10-30 | Derived from user-provided BN image tools. See SOURCE-NOTES.md. */\n';
const code=banner+'(function(){ if(window.BNImageKit) return;\n'+files.map(name=>'\n/* SOURCE: src/'+name+' */\n'+fs.readFileSync(path.join(root,'src',name),'utf8')).join('\n')+'\n})();\n';
fs.mkdirSync(path.join(root,'dist'),{recursive:true});
fs.writeFileSync(path.join(root,'dist','bn-image-kit.js'),code);
console.log('Built dist/bn-image-kit.js ('+Buffer.byteLength(code)+' bytes)');
