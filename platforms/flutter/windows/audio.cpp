#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <mmsystem.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <vector>

#include "audio.h"

namespace {

enum Error { ok, unreadable, unsupported, noOutput, interrupted, invalid, noFile, failed };
using Count = int64_t;
struct Frame {
  float l = 0, r = 0;
};

uint16_t u16(const uint8_t* p) { return p[0] | (p[1] << 8); }
uint32_t u32(const uint8_t* p) { return u16(p) | (uint32_t(u16(p+2)) << 16); }

// RIFF metadata can precede the samples. Keep an open file, not an entire
// decoded recording. All sample reads are bounded by a single render span.
class Wave {
 public:
  int hz = 0;
  Count frames = 0;

  Wave() = default;
  Wave(const Wave&) = delete;
  Wave& operator=(const Wave&) = delete;
  ~Wave() { if (file_ != INVALID_HANDLE_VALUE) CloseHandle(file_); }

  void open(const wchar_t* path) {
    if (!path || !*path) throw unreadable;
    file_ = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, nullptr,
                        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    LARGE_INTEGER size{};
    if (file_ == INVALID_HANDLE_VALUE || !GetFileSizeEx(file_, &size)) throw unreadable;
    uint8_t b[40]{};
    if (size.QuadPart < 12) throw unsupported;
    read(0, b, 12);
    const Count end = 8 + Count(u32(b+4));
    if (memcmp(b,"RIFF",4) || memcmp(b+8,"WAVE",4) || end > size.QuadPart) throw unsupported;
    for (Count pos = 12; pos+8 <= end;) {
      read(pos, b, 8);
      const auto len = u32(b+4);
      pos += 8;
      if (pos+len > end) throw unsupported;
      if (!memcmp(b,"fmt ",4)) {
        if (len < 16) throw unsupported;
        read(pos, b, std::min<uint32_t>(len, 40));
        auto format = u16(b);
        if (format == 0xfffe) {  // WAVE_FORMAT_EXTENSIBLE
          // PCM and IEEE float share the remainder of the subtype GUID.
          static constexpr uint8_t tail[] = {0,0,0,0,16,0,128,0,0,170,0,56,155,113};
          if (len < 40 || u16(b+16) < 22 || memcmp(b+26,tail,sizeof(tail))) throw unsupported;
          format = u16(b+24);
        }
        channels_ = u16(b+2);
        hz = int(u32(b+4));
        stride_ = u16(b+12);
        const auto bits = u16(b+14);
        width_ = bits/8;
        floating_ = format == 3;
        if (channels_ < 1 || channels_ > 2 || hz < 8000 || hz > 192000 ||
            bits % 8 || width_ < 1 || width_ > 4 || stride_ != channels_*width_ ||
            (format != 1 && !(floating_ && bits == 32))) throw unsupported;
      } else if (!memcmp(b,"data",4) && len > 0 && stride_) {
        if (len % stride_ != 0) throw unsupported;
        offset_ = pos;
        frames = len / stride_;
        return;
      }
      pos += Count(len) + (len & 1);
    }
    throw unsupported;
  }

  void decode(Count first, int count, std::vector<Frame>& out) {
    if (first < 0 || count <= 0 || first+count > frames) throw invalid;
    bytes_.resize(count*stride_);
    read(offset_ + first*stride_, bytes_.data(), DWORD(bytes_.size()));
    out.resize(count);
    for (int i=0; i<count; ++i) {
      const auto p = bytes_.data() + i*stride_;
      const float l = sample(p);
      out[i] = {l, channels_ == 1 ? l : sample(p+width_)};
    }
  }

 private:
  HANDLE file_ = INVALID_HANDLE_VALUE;
  int width_ = 0, channels_ = 0, stride_ = 0;
  bool floating_ = false;
  Count offset_ = 0;
  std::vector<uint8_t> bytes_;

  void read(Count at, void* dst, DWORD length) {
    LARGE_INTEGER pos{};
    pos.QuadPart = at;
    DWORD done = 0;
    if (!SetFilePointerEx(file_, pos, nullptr, FILE_BEGIN) ||
        !ReadFile(file_, dst, length, &done, nullptr) || done != length) throw unreadable;
  }

  float sample(const uint8_t* p) const {
    if (floating_) {
      float f;
      memcpy(&f,p,sizeof(f));
      return std::isfinite(f) ? std::clamp(f,-1.f,1.f) : 0.f;
    }
    if (width_ == 1) return (int(*p)-128)/128.f;
    if (width_ == 2) return int16_t(u16(p))/32768.f;
    if (width_ == 3) return (int8_t(p[2])*65536+u16(p))/8388608.f;
    return int32_t(u32(p))/2147483648.f;
  }
};

// Pitch-preserving waveform-similarity overlap-add. The two channels move
// together. Pin the edges so a loop cannot borrow hits from adjacent bars.
void stretchSpan(const Frame* input, int n, Frame* out, int count, int hz) {
  if (n <= 0 || count <= 0) return;
  if (count == n) { std::copy_n(input, n, out); return; }
  const int hop = std::min(hz*24/1000, std::min(n,count)/4);
  if (hop < 2) {
    for (int i=0; i<count; ++i) out[i] = input[i*n/count];
    return;
  }
  const int grain = hop*2, steps = (count-grain+hop-1)/hop;
  const int search = std::min(hz/100, hop), guard = std::min(hz*8/1000,hop/2);
  std::copy_n(input, grain, out);
  int covered = grain;
  for (int step = 1; step <= steps; ++step) {
    const int dest = hop + int(std::lround(double(step-1)*(count-grain-hop)/(steps-1)));
    const int overlap = covered-dest;
    int src = n-grain;
    if (step < steps) {
      const int limit = n-grain-guard;
      const int center = std::clamp(int(std::lround(double(dest+hop)*n/count))-hop, guard, limit);
      const int lo = std::max(guard,center-search), hi = std::min(limit,center+search);
      auto match = [&](int first, int last, int delta, int stride) {
        double best = -2;
        for (int p=first; p<=last; p+=delta) {
          double dot = 0, a = 1e-12, b = 1e-12;
          for (int j=0; j<overlap; j+=stride) {
            const auto x = input[p+j], y = out[dest+j];
            dot += x.l*y.l + x.r*y.r;
            a += x.l*x.l + x.r*x.r;
            b += y.l*y.l + y.r*y.r;
          }
          const double score = dot/std::sqrt(a*b) - .06*std::abs(p-center)/search;
          if (score > best) { best = score; src = p; }
        }
      };
      match(lo,hi,5,11);
      match(std::max(lo,src-5),std::min(hi,src+5),1,3);
    }
    for (int i=0; i<overlap; ++i) {
      const float f = float(i)/overlap;
      auto& dst = out[dest+i];
      const auto x = input[src+i];
      dst.l += f*(x.l-dst.l);
      dst.r += f*(x.r-dst.r);
    }
    std::copy(input+src+overlap,input+src+grain,out+dest+overlap);
    covered = dest+grain;
  }
}

// As in the Web player, split near sharp attacks before stretching so an
// onset cannot win alignment more than once. Keep both ends sample exact.
void stretch(const std::vector<Frame>& in, std::vector<Frame>& out, int count, int hz) {
  const int n = int(in.size());
  out.resize(count);
  if (count == n) { std::copy(in.begin(),in.end(),out.begin()); return; }
  const int step = hz/500;
  std::vector<double> energy((n+step-1)/step);
  for (int i=1; i<n; ++i) {
    const double l = in[i].l-in[i-1].l, r = in[i].r-in[i-1].r;
    energy[i/step] += l*l+r*r;
  }
  const double floor = .02 * *std::max_element(energy.begin(),energy.end());
  std::vector<int> cuts;
  double history = 0;
  for (int i=1; i<int(energy.size()); ++i) {
    history += energy[i-1] - (i>=7 ? energy[i-7] : 0);
    if (energy[i] <= std::max(floor,7*history/std::min(i,6))) continue;
    if (cuts.empty() || i-cuts.back() >= 12) cuts.push_back(i);
    else if (energy[i] > 2*energy[cuts.back()]) cuts.back() = i;
  }
  int first = 0, dest = 0;
  auto section = [&](int last) {
    const int end = int(std::lround(double(last)*count/n));
    stretchSpan(in.data()+first,last-first,out.data()+dest,end-dest,hz);
    first = last;
    dest = end;
  };
  for (int cut : cuts) section(cut*step);
  section(n);
}

// Each pass owns a whole number of output frames. Round at the boundary,
// never per buffer. This is also how the native clock maps back to score time.
struct Timeline {
  Count start, end, loop;
  double rate;
  Count period(Count from) const {
    return std::max<Count>(1,std::llround((end-from)/rate));
  }
  Count source(Count played) const {
    auto from = start;
    const Count first = period(start);
    if (played >= first) {
      if (loop < 0) return end;
      from = loop;
      played = (played-first) % period(loop);
    }
    return from + Count(double(played)*(end-from)/period(from));
  }
};

struct Renderer {
  Timeline clock{};
  Count origin = 0, produced = 0, length = 0;
  std::vector<Frame> input, output;
  int consumed = 0;

  void start(Timeline plan) {
    clock = plan;
    origin = plan.start;
    length = plan.period(origin);
    produced = 0;
    consumed = 0;
    output.clear();
  }

  bool render(Wave& wave) {
    if (produced == length) {
      if (clock.loop < 0) return false;
      origin = clock.loop;
      length = clock.period(origin);
      produced = 0;
    }
    // Bound the working set even for an hour-long recording at half speed.
    const Count next = std::min(length, produced+wave.hz/4);
    auto at = [&](Count frame) {
      return origin + std::llround(double(frame)*(clock.end-origin)/length);
    };
    const Count first = at(produced);
    const int frames = int(at(next)-first);
    if (frames > 0) {
      wave.decode(first, frames, input);
      stretch(input, output, int(next-produced), wave.hz);
    } else {
      wave.decode(clock.end-1, 1, input);
      output.assign(int(next-produced),input.front());
    }
    produced = next;
    consumed = 0;
    return true;
  }

  int fill(Wave& wave, int16_t* pcm, int capacity) {
    int written = 0;
    while (written < capacity) {
      if (consumed == int(output.size()) && !render(wave)) break;
      const int count = std::min(capacity-written,int(output.size())-consumed);
      auto convert = [](float sample) {
        return int16_t(std::clamp(std::lround(sample*32768.f),-32768L,32767L));
      };
      for (int i=0; i<count; ++i) {
        const auto frame = output[consumed++];
        *pcm++ = convert(frame.l);
        *pcm++ = convert(frame.r);
      }
      written += count;
    }
    return written;
  }
};

// An unplugged driver can stop completing buffers without returning a write
// error. Wall time only detects a stall, never advances the practice clock.
struct OutputWatchdog {
  ULONGLONG last = 0;
  void check(ULONGLONG now, bool progressed) {
    if (progressed) last = now;
    if (now-last >= 2000) throw interrupted;
  }
};

// Each block covers about 16 ms. Two independent stretch workers can
// miss a refill under contention. Give only stretched pairs additional
// headroom, preserving the shorter gain response for normal playback.
constexpr int kReserveBlocks = 9;
constexpr int queueDepth(bool paired, double speed) {
  return paired && speed != 1.0 ? kReserveBlocks : 5;
}

class Deck {
 public:
  Deck() {
    event_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!event_) throw failed;
    worker_ = CreateThread(nullptr, 0, run, this, 0, nullptr);
    if (!worker_) { CloseHandle(event_); throw failed; }
  }

  Deck(const Deck&) = delete;
  Deck& operator=(const Deck&) = delete;
  ~Deck() {
    {
      Guard guard(lock_);
      exiting_ = true;
    }
    SetEvent(event_);
    WaitForSingleObject(worker_, INFINITE);
    CloseHandle(worker_);
    release();
    CloseHandle(event_);
  }

  template<class Op> int command(Op op) {
    Guard guard(lock_);
    try { op(); return ok; }
    catch (Error code) {
      if (code == interrupted || code == failed) release();
      return code;
    } catch (...) { release(); return failed; }
  }

  void open(const wchar_t* filename) {
    auto next = std::make_unique<Wave>();
    next->open(filename);
    release();
    wave_ = std::move(next);
    error_ = ok;
    parked_ = 0;
    loop_ = -1;
    end_ = wave_->frames;
    speed_ = 1;
    gain_ = previousGain_ = 1;
  }

  void play(bool hold = false) {
    if (!wave_) throw noFile;
    if (playing_) return;
    error_ = ok;
    if (parked_ >= end_) parked_ = std::max<Count>(loop_,0);
    if (!device_) prepare();
    if (hold && waveOutPause(device_) != MMSYSERR_NOERROR) throw interrupted;
    depth_ = queueDepth(hold, speed_);
    renderer_.start({parked_,end_,loop_,speed_});
    completed_ = submitted_ = 0;
    first_ = pending_ = 0;
    watchdog_.last = GetTickCount64();
    playing_ = true;
    // Enqueue before success so an unavailable device is visible to the UI.
    try { pump(); }
    catch (...) { release(); throw; }
  }

  void restart() {
    if (!device_ || !playing_ || waveOutRestart(device_) != MMSYSERR_NOERROR)
      throw interrupted;
  }

  void pause() {
    if (!playing_) return;
    parked_ = current();
    playing_ = false;
    if (waveOutReset(device_) != MMSYSERR_NOERROR) throw interrupted;
  }

  void seek(double seconds) {
    if (!wave_) throw noFile;
    if (!std::isfinite(seconds)) throw invalid;
    const bool resume = playing_;
    pause();
    parked_ = frames(seconds);
    clampLoop();
    if (resume && parked_ < end_) play();
  }

  void gain(double value) {
    if (!std::isfinite(value) || value < 0 || value > 1) throw invalid;
    gain_ = value;
    if (!playing_) previousGain_ = value;
  }

  void rate(double speed) {
    if (!std::isfinite(speed) || speed < .5 || speed > 1.25) throw invalid;
    if (speed == speed_) return;
    const bool resume = playing_;
    pause();
    speed_ = speed;
    if (resume) play();
  }

  void loop(double a, double b, bool leadIn = false) {
    if (!wave_) throw noFile;
    const bool clear = a == -1 && b == -1;
    if (!clear && (!std::isfinite(a) || !std::isfinite(b) || a < 0 || b <= a)) throw invalid;
    const Count lo = clear ? -1 : frames(a), hi = clear ? wave_->frames : frames(b);
    if (!clear && hi-lo < wave_->hz/100) throw invalid;
    if (loop_ == lo && end_ == hi && (leadIn || parked_ >= lo)) return;
    const bool resume = playing_;
    pause();
    loop_ = lo;
    end_ = hi;
    if (!leadIn || parked_ >= hi) clampLoop();
    if (resume) play();
  }

  double position() {
    Guard guard(lock_);
    return wave_ ? double(current()) / wave_->hz : 0;
  }

  int playing() {
    Guard guard(lock_);
    if (error_ != ok) {
      const int result = -int(error_);
      error_ = ok;
      return result;
    }
    return playing_;
  }

 private:
  struct Guard {
    SRWLOCK& lock;
    explicit Guard(SRWLOCK& item): lock(item) { AcquireSRWLockExclusive(&lock); }
    ~Guard() { ReleaseSRWLockExclusive(&lock); }
  };

  struct Block {
    WAVEHDR header{};
    std::vector<int16_t> pcm;
  };
  int depth_ = queueDepth(false, 1.0);
  SRWLOCK lock_ = SRWLOCK_INIT;
  HANDLE event_ = nullptr, worker_ = nullptr;
  bool exiting_ = false, playing_ = false;
  OutputWatchdog watchdog_;
  Error error_ = ok;
  std::unique_ptr<Wave> wave_;
  HWAVEOUT device_ = nullptr;
  std::array<Block,kReserveBlocks> queue_;
  int first_ = 0, pending_ = 0;
  Count completed_ = 0, submitted_ = 0;
  Count parked_ = 0, loop_ = -1, end_ = 0;
  double speed_ = 1;
  double gain_ = 1, previousGain_ = 1;
  Renderer renderer_;

  Count frames(double seconds) const {
    return std::llround(std::clamp(seconds*wave_->hz,0.,double(wave_->frames)));
  }

  void clampLoop() {
    if (loop_ >= 0 && (parked_ < loop_ || parked_ >= end_)) parked_ = loop_;
  }

  Count current() {
    if (!playing_) return parked_;
    // The driver can substitute a different time unit. Completed buffers
    // are a conservative clock if the device does not report a position.
    MMTIME t{};
    t.wType = TIME_SAMPLES;
    Count played = completed_;
    if (waveOutGetPosition(device_, &t, sizeof(t)) == MMSYSERR_NOERROR) {
      Count rollover = Count(1)<<32;
      if (t.wType == TIME_SAMPLES) played = t.u.sample;
      if (t.wType == TIME_BYTES) { played = t.u.cb/4; rollover /= 4; }
      if (t.wType == TIME_MS) {
        played = Count(t.u.ms)*wave_->hz/1000;
        rollover = rollover*wave_->hz/1000;
      }
      played += ((completed_-played+rollover/2)/rollover)*rollover;
    }
    return renderer_.clock.source(std::clamp(played,completed_,submitted_));
  }

  void prepare() {
    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_PCM;
    format.nChannels = 2;
    format.nSamplesPerSec = wave_->hz;
    format.nAvgBytesPerSec = wave_->hz*4;
    format.nBlockAlign = 4;
    format.wBitsPerSample = 16;
    if (waveOutOpen(&device_, WAVE_MAPPER, &format, DWORD_PTR(event_),
                    0, CALLBACK_EVENT) != MMSYSERR_NOERROR) {
      device_ = nullptr;
      throw noOutput;
    }
    for (auto& block : queue_) {
      block.pcm.resize((wave_->hz/64)*2);
      auto& header = block.header;
      header = {};
      header.lpData = reinterpret_cast<char*>(block.pcm.data());
      header.dwBufferLength = DWORD(block.pcm.size()*sizeof(int16_t));
      if (waveOutPrepareHeader(device_, &header, sizeof(header)) != MMSYSERR_NOERROR)
        throw interrupted;
    }
  }

  void release() {
    playing_ = false;
    if (!device_) return;
    waveOutReset(device_);
    for (auto& block : queue_) {
      auto& header = block.header;
      if (header.dwFlags & WHDR_PREPARED)
        waveOutUnprepareHeader(device_, &header, sizeof(header));
    }
    waveOutClose(device_);
    device_ = nullptr;
  }

  void pump() {
    const auto before = completed_;
    while (pending_) {
      const auto& header = queue_[first_].header;
      if (!(header.dwFlags & WHDR_DONE)) break;
      completed_ += header.dwBufferLength/4;
      first_ = (first_+1)%depth_;
      --pending_;
    }
    watchdog_.check(GetTickCount64(),completed_ != before);
    while (pending_ < depth_) {
      auto& block = queue_[(first_+pending_)%depth_];
      const int count = renderer_.fill(*wave_,block.pcm.data(),int(block.pcm.size()/2));
      if (!count) break;
      // Ramp only this deck's next buffer. Never restart a transport for volume.
      if (gain_ != 1 || previousGain_ != 1) {
        const double slope = (gain_ - previousGain_) / count;
        for (int frame = 0; frame < count; ++frame) {
          const double scale = previousGain_ + slope * (frame + 1);
          auto* pair = block.pcm.data() + frame * 2;
          for (int c = 0; c < 2; ++c)
            pair[c] = int16_t(std::lround(pair[c] * scale));
        }
        previousGain_ = gain_;
      }
      auto& header = block.header;
      header.dwBufferLength = DWORD(count*4);
      if (waveOutWrite(device_, &header, sizeof(header)) != MMSYSERR_NOERROR)
        throw interrupted;
      submitted_ += count;
      ++pending_;
    }
    if (!pending_) {
      parked_ = end_;
      release();
    }
  }

  void failPlayback(Error code) {
    error_ = code;
    parked_ = current();
    release();
  }

  static DWORD WINAPI run(void* context) {
    auto self = static_cast<Deck*>(context);
    DWORD timeout = INFINITE;
    for (;;) {
      WaitForSingleObject(self->event_, timeout);
      Guard guard(self->lock_);
      if (self->exiting_) return 0;
      if (self->playing_) {
        try { self->pump(); }
        catch (Error code) { self->failPlayback(code); }
        catch (...) { self->failPlayback(failed); }
      }
      timeout = self->playing_ ? 32 : INFINITE;
    }
  }
};

} // namespace

BR_AUDIO void* br_audio_create() {
  try { return new Deck(); }
  catch (...) { return nullptr; }
}

template<class Op> static int operate(void* deck, Op op) {
  auto* d = static_cast<Deck*>(deck);
  return d ? d->command([&]{ op(*d); }) : noFile;
}

BR_AUDIO int br_audio_open(void* deck, const wchar_t* path) {
  return operate(deck,[&](Deck& d){ d.open(path); });
}
BR_AUDIO int br_audio_play(void* deck) {
  return operate(deck,[](Deck& d){ d.play(); });
}
// Fill both driver queues before starting either clock. Opening a second
// device and time-stretching its first buffer can take several beat frames.
BR_AUDIO int br_audio_play_pair(void* mainDeck, void* overlay) {
  if (!mainDeck || !overlay || mainDeck == overlay) return invalid;
  auto prime = [](Deck& d){ d.pause(); d.play(true); };
  auto start = [](Deck& d){ d.restart(); };
  int status = operate(mainDeck, prime);
  if (!status) status = operate(overlay, prime);
  if (!status) status = operate(mainDeck, start);
  if (!status) status = operate(overlay, start);
  if (status) {
    br_audio_pause(mainDeck);
    br_audio_pause(overlay);
  }
  return status;
}
BR_AUDIO int br_audio_pause(void* deck) {
  return operate(deck,[](Deck& d){ d.pause(); });
}
BR_AUDIO int br_audio_seek(void* deck, double seconds) {
  return operate(deck,[&](Deck& d){ d.seek(seconds); });
}
BR_AUDIO int br_audio_gain(void* deck, double gain) {
  return operate(deck,[&](Deck& d){ d.gain(gain); });
}
BR_AUDIO int br_audio_rate(void* deck, double rate) {
  return operate(deck,[&](Deck& d){ d.rate(rate); });
}
BR_AUDIO int br_audio_loop(void* deck, double start, double end) {
  return operate(deck,[&](Deck& d){ d.loop(start,end); });
}
BR_AUDIO int br_audio_lead_in(void* deck, double start, double end) {
  return operate(deck,[&](Deck& d){ d.loop(start,end,true); });
}
BR_AUDIO double br_audio_position(void* deck) {
  return deck ? static_cast<Deck*>(deck)->position() : 0;
}
BR_AUDIO int br_audio_playing(void* deck) {
  return deck ? static_cast<Deck*>(deck)->playing() : 0;
}
BR_AUDIO void br_audio_dispose(void* deck) {
  delete static_cast<Deck*>(deck);
}
