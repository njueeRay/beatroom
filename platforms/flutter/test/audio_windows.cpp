// Compile this file alone with -std=c++17 -O2 -lwinmm. By default no
// playback device is opened. Pass --device to exercise the WinMM clock.
#include "../windows/audio.cpp"
#include <cstdio>
#include <stdexcept>

namespace {
void check(bool good,const char* what) {
  if (!good) throw std::runtime_error(what);
}

void testPitch() {
  for (const int hz : {24000,44100,48000}) {
    const int size = hz/4;
    std::vector<Frame> input(size);
    for (int i=0; i<size; ++i) {
      const float x = float(std::sin(440*2*3.141592653589793*i/hz));
      input[i] = {x,-x};
    }
    for (const double rate : {.5,.75,1.,1.25}) {
      std::vector<Frame> out;
      const int length = int(std::lround(size/rate));
      stretch(input,out,length,hz);
      check(out.size() == size_t(length),"output length");
      int crossings = 0;
      for (int i=1; i<length; ++i) {
        check(out[i].l == -out[i].r,"stereo coherence");
        if (out[i-1].l <= 0 && out[i].l > 0) ++crossings;
      }
      check(std::abs(crossings - 440.*length/hz) < 2.5,"440 Hz pitch");
    }
  }
  std::puts("PASS 440 Hz tone and stereo coherence at four rates, three sample rates");
}

void testOnsets() {
  const int hz = 48000;
  std::vector<Frame> in(12000),out;
  for (int i : {0,4800,9600}) in[i] = {1,1};
  for (double speed : {.5,.75,1.,1.25}) {
    stretch(in,out,int(in.size()/speed),hz);
    check(std::count_if(out.begin(),out.end(),[](auto x){return x.l > .5f;}) == 3,"hit count");
    for (int i : {0,4800,9600}) check(out[int(i/speed)].l == 1,"hit alignment");
  }
  std::puts("PASS three isolated onsets at 50/75/100/125 percent");
}

struct Fixture {
  wchar_t file[MAX_PATH]{};
  Fixture() {
    wchar_t folder[MAX_PATH]{};
    const auto length = GetTempPathW(MAX_PATH,folder);
    check(length && length < MAX_PATH && GetTempFileNameW(folder,L"brw",0,file),"test temp file");
  }
  ~Fixture() { DeleteFileW(file); }
  void write() {
    constexpr int hz = 44100, frames = hz * 2;
    std::vector<uint8_t> data(frames*2+56);
    auto word = [&](int at, uint32_t value) { memcpy(data.data()+at,&value,4); };
    memcpy(data.data(),"RIFF",4);
    word(4,uint32_t(data.size()-8));
    memcpy(data.data()+8,"WAVEfmt ",8);
    word(16,16); word(20,0x00010001);
    word(24,hz); word(28,hz*2); word(32,0x00100002);
    memcpy(data.data()+36,"JUNK",4);
    word(40,3);  // Odd chunk length, then a padding byte.
    memcpy(data.data()+48,"data",4);
    word(52,frames*2);
    for (int i=0; i<frames; ++i) data[56+i*2] = uint8_t(i%32);
    auto f = CreateFileW(file,GENERIC_WRITE,0,nullptr,TRUNCATE_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    check(f != INVALID_HANDLE_VALUE,"open fixture");
    DWORD written = 0;
    const bool good = WriteFile(f,data.data(),DWORD(data.size()),&written,nullptr) && written == data.size();
    CloseHandle(f);
    check(good,"write fixture");
  }
};

void testTransport(bool device) {
  OutputWatchdog watch;
  watch.check(10000,true);
  watch.check(11999,false);
  watch.check(12000,true);
  watch.check(13999,false);
  bool stalled = false;
  try { watch.check(14000,false); }
  catch (Error error) { stalled = error == interrupted; }
  check(stalled,"stalled device timeout");
  std::puts("PASS stalled output guard with a simulated 2 s interruption");
  Fixture fixture;
  auto dispose = [](void* p) { br_audio_dispose(p); };
  std::unique_ptr<void,decltype(dispose)> deck(br_audio_create(),dispose);
  void* d = deck.get();
  check(d && br_audio_play(d) == noFile,"empty");
  check(br_audio_open(d,fixture.file) == unsupported,"zero length");
  fixture.write();
  check(br_audio_open(d,fixture.file) == ok,"RIFF metadata and mono");
  check(br_audio_rate(d,.4) == invalid && br_audio_rate(d,.75) == ok,"rate");
  check(br_audio_loop(d,.8,.2) == invalid,"invalid loop");
  check(br_audio_lead_in(d,.4,.8) == ok && br_audio_position(d) == 0,"lead in");
  check(br_audio_seek(d,1.2) == ok && br_audio_position(d) == .4,"loop seek clamp");
  check(br_audio_loop(d,-1,-1) == ok && br_audio_seek(d,0) == ok,"reset");
  {
    Wave wave;
    wave.open(fixture.file);
    Renderer renderer;
    const Timeline plan{0,35280,17640,.75};
    renderer.start(plan);
    std::vector<int16_t> block(1024);
    for (Count i=0; i<300; ++i)
      check(renderer.fill(wave,block.data(),512)==512,"render across loop boundary");
    check(plan.source(47039)<35280 && plan.source(47040)==17640 && plan.source(70560)==17640,
          "clock wraps without repeating lead in");
    renderer.start({44101,88200,-1,1.});
    int total=0, frames;
    while ((frames=renderer.fill(wave,block.data(),512))>0) {
      for (int i=0;i<frames;++i) {
        const auto expected=(44101+total+i)%32;
        check(block[i*2]==expected && block[i*2+1]==expected,"sample identity");
      }
      total+=frames;
      check(total<88200,"bounded end");
    }
    check(total==44099,"partial last buffer");
  }
  std::puts("PASS WAV decode, partial EOF, seek, lead in, exact loop clock and full-speed PCM");
  check(queueDepth(true, .75) > queueDepth(false, .75) &&
        queueDepth(true, 1.) == queueDepth(false, 1.), "paired stretch reserve");
  if (!device) return;
  {
    std::unique_ptr<void,decltype(dispose)> overlay(br_audio_create(),dispose);
    auto* o = overlay.get();
    check(o && br_audio_open(o,fixture.file)==ok && br_audio_rate(o,.75)==ok,
          "load overlay");
    check(br_audio_play_pair(d,o)==ok,"prime stretched pair");
    Sleep(350);
    check(br_audio_position(d)>0 && br_audio_position(o)>0,"paired clocks");
    check(br_audio_pause(d)==ok && br_audio_pause(o)==ok,"pause pair");
    check(br_audio_seek(d,0)==ok,"return to single deck");
  }
  check(br_audio_lead_in(d,.4,.8) == ok && br_audio_play(d)==ok,"start device");
  const auto start = GetTickCount64();
  int wraps = 0;
  double last = 0;
  while (wraps < 2 && GetTickCount64()-start<3500) {
    Sleep(10);
    const double current = br_audio_position(d);
    check(br_audio_playing(d) && current>=0 && current<.8,"clock range");
    if (current < last-.15) {
      ++wraps;
      check(current>=.4,"no repeated lead in");
      std::printf("loop %d %.5f -> %.5f at %llu ms\n",wraps,last,current,GetTickCount64()-start);
    }
    last = current;
  }
  check(wraps == 2,"two wraps");
  check(br_audio_pause(d)==ok && !br_audio_playing(d),"pause");
  last = br_audio_position(d);
  Sleep(100);
  check(last==br_audio_position(d),"paused clock");
  check(br_audio_rate(d,1)==ok && br_audio_loop(d,-1,-1)==ok && br_audio_seek(d,1.8)==ok &&
        br_audio_play(d)==ok,"resume");
  for (int n=0;n<100 && br_audio_playing(d);++n) Sleep(10);
  check(!br_audio_playing(d) && br_audio_position(d)==2.,"finished");
  std::puts("PASS WinMM device, pause/resume and exact EOF");
}
}  // namespace

int main(int argc,char** argv) {
  const bool device = argc==2 && !strcmp(argv[1],"--device");
  if (argc!=1 && !device) return 2;
  try {
    testPitch();
    testOnsets();
    testTransport(device);
    return 0;
  } catch (const std::exception& e) { std::fprintf(stderr,"FAIL %s\n",e.what()); }
  catch (...) { std::fprintf(stderr,"FAIL unexpected native error\n"); }
  return 1;
}
