import surfaceNets from './surfacenets.js';

export default function worker (self) {
  self.addEventListener('message', (e) => {
    const [dim, , pixdim, level, data] = e.data;
    const { positions, indices } = surfaceNets(data, dim, pixdim, level);
    // the buffers are handed over, not copied
    self.postMessage([positions, indices], [positions.buffer, indices.buffer]);
  });
}
