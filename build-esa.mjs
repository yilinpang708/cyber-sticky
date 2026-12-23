import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Pin the separately hosted portfolio without publishing its media in Git.
const files = {
  'index.html':'bdeefc739a07dd418e796156aa82a957e47cd030e7c6f2761e0926b4c30e4f70',
  'styles.css':'37e42df31ef88dbfd6df8954a867205e7e332f75a1daa5af76f9f9d426010c72',
  'demo.js':'8a8343de67e89aace3805a4f117c42b3b80d7a1417d469cb975233d459e3b90e',
  'media/cyber-sticky-demo.mp4':'9d2ac03bb0a69dbca1ea35d2e86184bf9b3522c8496240434900bb96357f862c',
  'media/cyber-sticky-poster.jpg':'38f4fc203501e7e7ce094e7c9ec71e965f8fee8219899518f34ce4d310a01302'
};
await mkdir('dist/media',{recursive:true});
await mkdir('dist/sticky',{recursive:true});
for (const [file,hash] of Object.entries(files)) {
  const url = 'https://test.pangyilin.com/' + (file==='index.html'?'':file);
  for(let i=0;i<3;i++){
    try {
      const res=await fetch(url,{signal:AbortSignal.timeout(60000)});
      if(!res.ok) throw Error(file+' '+res.status);
      const data=Buffer.from(await res.arrayBuffer());
      if(createHash('sha256').update(data).digest('hex')!==hash) throw Error(file+' checksum mismatch');
      await writeFile('dist/'+file,data);
      break;
    } catch(err){if(i===2)throw err;}
  }
}
for(const file of ['styles.css','peel.css','peel.js','app.js']) await copyFile('vercel-site/'+file,'dist/sticky/'+file);
const html=await readFile('vercel-site/index.html','utf8');
await writeFile('dist/sticky/index.html',html.replaceAll('href="/','href="./').replaceAll('src="/','src="./'));
