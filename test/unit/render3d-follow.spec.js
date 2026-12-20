const { expect } = require('chai');
const follow = require('../../controller/mri/render3d-follow');
const { createFollowSender } = require('../../view/shared/followSender');

const ID = '0123456789abcdef';
const connection = (role) => {
  const written = [];
  let close;
  const res = { written, write: (s) => written.push(JSON.parse(s.slice(6))), writeHead: () => null, status: (code) => ({ end: () => { res.code = code; } }) };
  follow.listen({ params: { id: ID }, query: { role }, on: (e, f) => { close = f; } }, res);

  return { res, close: () => close && close() };
};
const post = (body, id = ID) => {
  let code;
  follow.publish({ params: { id }, body }, { status: (c) => {
    code = c;

    return { end: () => null };
  } });

  return code;
};

describe('UNIT TESTING THE 3D FOLLOWING', function () {
  it('tells the viewer of a follower, relays to it, and forgets an empty channel', function () {
    const viewer = connection('viewer');
    const follower = connection('follower');
    expect(viewer.res.written.map((m) => m.type)).to.deep.equal(['hello', 'join']);
    expect(post({ type: 'section', plane: { axis: 1 } })).to.equal(204);
    expect(follower.res.written[1]).to.deep.equal({ type: 'section', plane: { axis: 1 } });
    expect(viewer.res.written).to.have.length(2);
    viewer.close();
    follower.close();
    expect(follow.channels.size).to.equal(0);
  });

  it('tells a viewer that connects of a follower already there', function () {
    const follower = connection('follower');
    const viewer = connection('viewer');
    expect(viewer.res.written.map((m) => m.type)).to.deep.equal(['hello', 'join']);
    viewer.close();
    follower.close();
  });

  it('refuses a bad channel name or kind of message', function () {
    expect(post({ type: 'volume' }, 'nope')).to.equal(400);
    expect(post({ type: 'eval' })).to.equal(400);
  });

  it('sends the changes in order, and only the last of the sections waiting', async function () {
    const sent = [];
    let source;
    const target = createFollowSender({
      url: '/f',
      volume: () => new Uint8Array([1, 2, 3]),
      onJoin: (t) => { t.setRender3DVolume(); },
      EventSource: class { constructor() { source = this; } }, // eslint-disable-line consistent-this
      fetch: (url, { body }) => Promise.resolve(sent.push(JSON.parse(body)))
    });
    expect(target.listening).to.equal(false);
    source.onmessage({ data: '{"type":"join"}' });
    expect(target.listening).to.equal(true);
    target.setRender3DSection({ voxel: 1 });
    target.setRender3DSection({ voxel: 2 });
    await target.setRender3DVoxels([5], [1]);
    expect(sent).to.deep.equal([
      { type: 'volume', niigz: 'AQID' },
      { type: 'section', plane: { voxel: 2 } },
      { type: 'voxels', indices: [5], values: [1] }
    ]);
  });
});
