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
