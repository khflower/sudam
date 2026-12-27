# 수담 4.0 · 렌주 웹앱

[웹에서 대국하기](https://khflower.github.io/sudam/) · [전체 소스 다운로드](https://khflower.github.io/sudam/Sudam-4.0-source.zip)

수담은 15×15 렌주 오목 앱입니다. 1~20단계는 자체 Rust 엔진을 사용합니다. 21단계와 모든 단계의 힌트에는 Rapfi 0.45.2를 사용합니다. 브라우저의 Web Worker가 기기 안에서 계산합니다. 모듈과 모델 파일은 처음 사용할 때 내려받습니다.

## 라이선스

수담 기여자 © 2026. 이 웹 배포판은 GNU GPL 버전 3에 따라 수정 및 재배포할 수 있습니다. 어떠한 보증도 제공되지 않습니다. LICENSE.txt에 전문이 들어 있습니다. 외부 라이브러리 및 자료의 저작권과 원 라이선스는 각 파일에 유지됩니다.

- Rapfi © Rapfi developers. [사용한 버전](https://github.com/dotb1ue/rapfi/tree/79f5d56a0ca76c46571ffe7be47328cb5371db19)과 기여자 목록 AUTHORS.txt를 참고하세요.
- [Rapfi Networks](https://github.com/dotb1ue/rapfi-networks/tree/7eeb19b55219a48138756293f92211a1539bab4d)의 신경망 및 패턴 가중치는 CC0 1.0입니다. CC0.txt와 vendor/Networks/LICENSE를 참고하세요.
- 2026-12-27 변경 사항은 렌주 전용 모델 선별, 좌표 변환 해제, 해시 테이블 16MiB 설정, WebAssembly 단일 스레드 빌드와 Closure 옵션 변경입니다. Rapfi의 탐색 알고리즘은 수정하지 않았습니다.

## 웹 빌드

소스 ZIP을 풀고 최상위 폴더에서 실행하세요. Linux, Python 3, Rust 1.101.0, CMake 3.31.6, Make, Emscripten 7.0.5 환경에서 만들었습니다. emsdk_env.sh를 먼저 활성화하세요.

```sh
rustup target add wasm32-unknown-unknown
bash source/build.sh
bash rapfi-build.sh
python3 source/package.py
python3 -m http.server 8080 --directory pages
```

브라우저에서 http://localhost:8080/ 을 엽니다. GitHub Pages에서는 pages 폴더의 내용물을 게시합니다. 사이트의 소스 다운로드 주소를 다른 곳으로 바꾸려면 source/game.js에서 링크를 변경하세요.

source/engine.rs, graph.rs, neural.rs와 가중치 파일이 수담의 WebAssembly 모듈 두 개를 만듭니다. vendor/Rapfi와 vendor/Networks를 사용해 Rapfi의 JS, WASM, 데이터 파일을 생성합니다. source/worker.js에서 렌주 규칙과 한 수 제한 시간 3초를 지정합니다. source/ladder.js에서 기존 단계의 설정을 복원합니다. source/starts.json에는 사용자가 제공한 오프닝북의 유불리 번호 4(동등) 수순 236개가 있습니다. 5수까지의 좌표만 포함합니다.
