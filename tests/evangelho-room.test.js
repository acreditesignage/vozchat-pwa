import assert from 'node:assert/strict';
import test from 'node:test';
import * as studio from '../public/evangelho-room.js';

function audioGraph() {
  const nodes = [];
  const node = (kind) => {
    const current = {
      kind,
      outputs: new Set(),
      gain: { value: 1 },
      connect(output) { this.outputs.add(output); },
      disconnect() { this.outputs.clear(); },
    };
    nodes.push(current);
    return current;
  };
  const outputTrack = { kind: 'audio', stopped: false, stop() { this.stopped = true; } };
  const context = {
    outputTrack,
    destination: node('speakers'),
    createGain: () => node('gain'),
    createMediaElementSource: () => node('music'),
    createMediaStreamSource: () => node('voice'),
    createMediaStreamDestination: () => Object.assign(node('broadcast'), {
      stream: { getAudioTracks: () => [outputTrack] },
    }),
    resume: async () => {},
    close: async () => {},
  };
  const element = {
    src: '',
    loop: false,
    paused: true,
    play: async function () { this.paused = false; },
    pause() { this.paused = true; },
    removeAttribute(name) { if (name === 'src') this.src = ''; },
    load() {},
  };
  const inputTrack = { stopped: false, stop() { this.stopped = true; } };
  return { context, nodes, element, inputTrack, stream: { getTracks: () => [inputTrack] } };
}

test('studio publishes one audio mix with independently adjustable voice and music', () => {
  const { context, nodes, element, stream } = audioGraph();
  const mixer = studio.createBroadcastMixer(context, element);
  mixer.setMicrophone(stream);
  mixer.setVoiceLevel(0.25);
  mixer.setMusicLevel(0.75);
  const voice = nodes.find(node => node.kind === 'voice');
  const music = nodes.find(node => node.kind === 'music');
  const [voiceGain] = voice.outputs;
  const [musicGain] = music.outputs;
  const broadcast = nodes.find(node => node.kind === 'broadcast');
  assert.equal(mixer.track, context.outputTrack);
  assert.equal(voiceGain.gain.value, 0.25);
  assert.equal(musicGain.gain.value, 0.75);
  assert.deepEqual([...voiceGain.outputs], [broadcast]);
  assert.ok(musicGain.outputs.has(broadcast));
  assert.ok(musicGain.outputs.has(context.destination));
});

test('switching off the host mic releases capture while music keeps playing', async () => {
  const { context, nodes, element, inputTrack, stream } = audioGraph();
  const mixer = studio.createBroadcastMixer(context, element);
  mixer.setMicrophone(stream);
  await mixer.play('/api/evangelho/music/example');
  mixer.setMicrophone(null);
  assert.equal(inputTrack.stopped, true);
  assert.equal(element.paused, false);
  assert.equal(nodes.find(node => node.kind === 'voice').outputs.size, 0);
});

test('leaving the studio stops both audio capture and playback', async () => {
  const { context, element, inputTrack, stream } = audioGraph();
  const mixer = studio.createBroadcastMixer(context, element);
  mixer.setMicrophone(stream);
  await mixer.play('/api/evangelho/music/example');
  mixer.close();
  assert.equal(context.outputTrack.stopped, true);
  assert.equal(inputTrack.stopped, true);
  assert.equal(element.paused, true);
  assert.equal(element.src, '');
});
