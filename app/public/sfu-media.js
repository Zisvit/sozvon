const LK = () => window.LivekitClient || window.LiveKitClient || window.livekit;

export class SfuMedia {
  constructor({ onTrack, onPeerState, onStatus, onError }) {
    this.onTrack = onTrack;
    this.onPeerState = onPeerState;
    this.onStatus = onStatus;
    this.onError = onError;
    this.room = null;
    this._micPub = null;
    this._screenVideoPub = null;
    this._screenAudioPub = null;
  }

  async connect({ url, token, iceServers }) {
    const lib = LK();
    if (!lib) throw new Error('LiveKit client not loaded');
    const opts = { adaptiveStream: true, dynacast: true };
    if (Array.isArray(iceServers) && iceServers.length) {
      opts.rtcConfig = { iceServers };
    }
    const room = new lib.Room(opts);
    this.room = room;
    this._lib = lib;

    room.on(lib.RoomEvent.TrackSubscribed, (track, pub, participant) => {
      const kind = pub.source === lib.Track.Source.ScreenShare
        ? 'video'
        : pub.source === lib.Track.Source.ScreenShareAudio
          ? 'screen-audio'
          : (track.kind === 'video' ? 'video' : 'audio');
      const msTrack = track.mediaStreamTrack;
      const stream = new MediaStream([msTrack]);
      this.onTrack?.(participant.identity, kind, stream, msTrack);
    });
    room.on(lib.RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
      const kind = pub.source === lib.Track.Source.ScreenShare
        ? 'video'
        : pub.source === lib.Track.Source.ScreenShareAudio
          ? 'screen-audio'
          : 'audio';
      this.onTrack?.(participant.identity, kind, null, null);
    });
    room.on(lib.RoomEvent.ParticipantDisconnected, (p) => {
      this.onPeerState?.(p.identity, { left: true });
    });
    room.on(lib.RoomEvent.ActiveSpeakersChanged, (speakers) => {
      const loud = new Set(speakers.map((s) => s.identity));
      for (const p of room.remoteParticipants.values()) {
        this.onPeerState?.(p.identity, { speaking: loud.has(p.identity) });
      }
    });
    room.on(lib.RoomEvent.Disconnected, () => this.onStatus?.('disconnected'));
    room.on(lib.RoomEvent.Reconnecting, () => this.onStatus?.('reconnecting'));
    room.on(lib.RoomEvent.Reconnected, () => this.onStatus?.('connected'));

    await room.connect(url, token, { autoSubscribe: true });
    this.onStatus?.('connected');
    return room;
  }

  async setMicrophoneEnabled(enabled) {
    if (!this.room) return;
    await this.room.localParticipant.setMicrophoneEnabled(!!enabled);
  }

  async publishScreen(videoTrack, audioTrack = null) {
    if (!this.room || !videoTrack) return;
    const lib = this._lib || LK();
    const optsV = { source: lib.Track.Source.ScreenShare, name: 'screen', simulcast: true };
    if (!this._screenVideoPub) {
      this._screenVideoPub = await this.room.localParticipant.publishTrack(videoTrack, optsV);
    } else {
      await this._screenVideoPub.replaceTrack(videoTrack);
    }
    if (audioTrack) {
      const optsA = { source: lib.Track.Source.ScreenShareAudio, name: 'screen-audio' };
      if (!this._screenAudioPub) {
        this._screenAudioPub = await this.room.localParticipant.publishTrack(audioTrack, optsA);
      } else {
        await this._screenAudioPub.replaceTrack(audioTrack);
      }
    } else {
      await this.unpublishScreenAudio();
    }
  }

  async unpublishScreenAudio() {
    if (!this.room || !this._screenAudioPub) return;
    try { await this.room.localParticipant.unpublishTrack(this._screenAudioPub.track); } catch {}
    this._screenAudioPub = null;
  }

  async unpublishScreen() {
    if (!this.room) return;
    if (this._screenAudioPub) { try { await this.room.localParticipant.unpublishTrack(this._screenAudioPub.track); } catch {} this._screenAudioPub = null; }
    if (this._screenVideoPub) { try { await this.room.localParticipant.unpublishTrack(this._screenVideoPub.track); } catch {} this._screenVideoPub = null; }
  }

  async getStats() {
    const room = this.room;
    if (!room) return null;
    let rttMs = null;
    let jitterMs = null;
    let packetsLost = 0;
    let packetsReceived = 0;
    let bytesReceived = 0;
    let bytesSent = 0;

    const eat = (stats) => {
      if (!stats) return;
      const iter = (report) => {
        if (!report || typeof report !== 'object') return;
        if (report.type === 'candidate-pair' && (report.nominated || report.selected || report.state === 'succeeded')) {
          const rtt = typeof report.currentRoundTripTime === 'number'
            ? report.currentRoundTripTime
            : (typeof report.totalRoundTripTime === 'number' && report.responsesReceived
              ? report.totalRoundTripTime / report.responsesReceived
              : null);
          if (typeof rtt === 'number' && Number.isFinite(rtt)) {
            const ms = Math.round(rtt * 1000);
            rttMs = rttMs == null ? ms : Math.max(rttMs, ms);
          }
        }
        if (report.type === 'inbound-rtp' && !report.isRemote) {
          if (typeof report.packetsLost === 'number') packetsLost += Math.max(0, report.packetsLost);
          if (typeof report.packetsReceived === 'number') packetsReceived += Math.max(0, report.packetsReceived);
          if (typeof report.jitter === 'number' && Number.isFinite(report.jitter)) {
            const ms = Math.round(report.jitter * 1000);
            jitterMs = jitterMs == null ? ms : Math.max(jitterMs, ms);
          }
          if (typeof report.bytesReceived === 'number') bytesReceived += Math.max(0, report.bytesReceived);
        }
        if (report.type === 'outbound-rtp' && !report.isRemote) {
          if (typeof report.bytesSent === 'number') bytesSent += Math.max(0, report.bytesSent);
        }
        if (report.type === 'remote-inbound-rtp' && typeof report.roundTripTime === 'number' && Number.isFinite(report.roundTripTime)) {
          const ms = Math.round(report.roundTripTime * 1000);
          rttMs = rttMs == null ? ms : Math.max(rttMs, ms);
        }
      };
      if (typeof stats.forEach === 'function') stats.forEach(iter);
      else if (Array.isArray(stats)) stats.forEach(iter);
    };

    try {
      // LiveKit v2 internals: engine.pcManager.publisher/subscriber
      const eng = room.engine;
      const pcm = eng?.pcManager || eng?.pcTransportManager;
      const pubs = [];
      const pub = pcm?.publisher?.pc || pcm?.publisher?._pc || eng?.publisher?.pc || eng?.pcManager?.publisher;
      const sub = pcm?.subscriber?.pc || pcm?.subscriber?._pc || eng?.subscriber?.pc || eng?.pcManager?.subscriber;
      const maybePc = (v) => v && typeof v.getStats === 'function' ? v : null;
      if (maybePc(pub)) pubs.push(pub);
      if (maybePc(sub)) pubs.push(sub);
      // some versions expose getStats() on transport
      const tryTransport = async (t) => {
        if (!t) return;
        if (typeof t.getStats === 'function') { eat(await t.getStats()); return; }
        if (t.pc && typeof t.pc.getStats === 'function') { eat(await t.pc.getStats()); return; }
        if (t._pc && typeof t._pc.getStats === 'function') { eat(await t._pc.getStats()); }
      };
      await tryTransport(pcm?.publisher);
      await tryTransport(pcm?.subscriber);
      // also local participant
      if (typeof room.localParticipant?.getStats === 'function') {
        eat(await room.localParticipant.getStats());
      }
      // fallback: direct PC objects if found
      for (const pc of pubs) { try { eat(await pc.getStats()); } catch {} }
    } catch {}

    // fallback RTT from engine/client if exposed
    try {
      const rtt = room?.engine?.client?.rtt ?? room?.engine?.rtt;
      if (rttMs == null && typeof rtt === 'number' && Number.isFinite(rtt) && rtt >= 0) {
        rttMs = Math.round(rtt > 10 ? rtt : rtt * 1000); // seconds or ms heuristic
      }
    } catch {}

    return { rttMs, jitterMs, packetsLost, packetsReceived, bytesReceived, bytesSent };
  }

  async disconnect() {
    const room = this.room;
    this.room = null;
    this._micPub = null;
    this._screenVideoPub = null;
    this._screenAudioPub = null;
    if (room) {
      try { await room.disconnect(true); } catch {}
    }
  }
}
