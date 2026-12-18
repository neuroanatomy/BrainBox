import { createChunkMesher } from './chunkmesher.js';

export default function worker (self) {
  let mesher = null;

  // the chunks are handed over, not copied
  const send = (chunks, all) => {
    const out = chunks.map(({ key, label, positions, indices, normals }) => ({ key, label, positions, indices, normals }));
    const transfer = out.flatMap((chunk) => [chunk.positions.buffer, chunk.indices.buffer, chunk.normals.buffer]);
    self.postMessage({ chunks: out, all }, transfer);
  };

  self.addEventListener('message', (e) => {
    const m = e.data;
    if (m.cmd === 'init') {
      mesher = createChunkMesher(m.data, m.dim, m.pixdim);
      send(mesher.meshAll(), true);
    } else if (mesher && m.cmd === 'edit') {
      const keys = mesher.edit(m.indices, m.values);
      if (keys.size > 0) { send(mesher.meshKeys(keys), false); }
    } else if (mesher && m.cmd === 'volume') {
      mesher.setData(m.data);
      send(mesher.meshAll(), true);
    }
  });
}
