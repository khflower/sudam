# 수담 4.1 · 렌주 웹앱

[웹에서 대국하기](https://khflower.github.io/sudam/) · [전체 소스 다운로드](https://khflower.github.io/sudam/Sudam-4.1-source.zip)

수담은 15×15 렌주 오목 앱입니다. 1~23단계는 자체 Rust 엔진을 사용합니다. 기본 난이도는 15단계입니다. 별도 옵션인 랩피와 모든 단계의 힌트에는 Rapfi 0.45.2를 사용합니다. 브라우저의 Web Worker가 기기 안에서 계산합니다. 모듈과 모델 파일은 처음 사용할 때 내려받습니다.

## 타라구찌 10

 타라구찌 룰로 시작에서 임시 흑·백 또는 무작위 배정을 선택합니다. 첫 수는 H8에 놓고, 2~4수는 중앙 3×3, 5×5, 7×7 안에 놓습니다. 스왑하지 않을 때는 판을 눌러 바로 둡니다. 4수 뒤 중앙 9×9 안을 누르면 흑 5수 하나를 놓고, 10개 두기를 누르면 후보 제안으로 들어갑니다. 4수 뒤 흑이 스왑하면 새 흑은 중앙 9×9 안에 5수 하나를 둡니다. 10개를 제안할 때는 판 전체에서 완성된 모양이 대칭으로 겹치지 않게 고릅니다. 판 가장자리까지의 거리가 달라도 회전·반사와 평행이동으로 겹치는 자리는 ×로 표시되며 선택할 수 없습니다. 백이 10개 중 하나를 고른 뒤에는 스왑 없이 6수를 두며, 단일 5수라면 마지막 스왑 기회가 있습니다.

초반 진행에는 source/game.js에 포함한 오프닝북의 5수별 유불리와 확률을 사용합니다. AI는 2수를 H9와 I9에서 같은 확률로, 3수를 해당 13개 주형에서 무작위로 고릅니다. 4수는 흑 유리 후보가 10개 미만인 수에 높은 확률을 주고, 흑으로 10개 이상의 유리한 5수를 알고 있으면 반드시 10개를 제안합니다. 단일 5수는 동등에 가깝게 제안합니다. 6수부터는 선택한 대국 엔진이 둡니다.

## 상위 단계와 전술 검사

기존 1~20단계의 탐색과 프로필을 유지합니다. 수담이 흑으로 두는 대국 중 H8 H9 I7 G9 G8 F8 F9 H10 한 수순에만 E7과 I11 중 하나를 각각 90%, 10% 확률로 둡니다. 랩피와 힌트, VCT 판독은 이 예외를 사용하지 않습니다.

source/apex와 source/plus에 상위 엔진과 테스트가 들어 있습니다. 빌드는 기존 엔진과 공유하는 신경망 가중치를 제외한 부분만 별도 파일로 저장합니다. Web Worker가 처음 사용할 때 두 부분을 조합합니다. 최고 단계는 한 수에 최대 3초를 사용합니다. VCT는 제한된 탐색 안에서 강제승을 증명했을 때만 위치를 표시합니다.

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
bash source/build-extra.sh
bash rapfi-build.sh
python3 source/package.py
python3 -m http.server 8080 --directory pages
```

브라우저에서 http://localhost:8080/ 을 엽니다. GitHub Pages에서는 pages 폴더의 내용물을 게시합니다. 사이트의 소스 다운로드 주소를 다른 곳으로 바꾸려면 source/game.js에서 링크를 변경하세요.

source/engine.rs, graph.rs, neural.rs와 가중치 파일이 수담의 WebAssembly 모듈 두 개를 만듭니다. vendor/Rapfi와 vendor/Networks를 사용해 Rapfi의 JS, WASM, 데이터 파일을 생성합니다. source/worker.js에서 렌주 규칙과 한 수 제한 시간 3초를 지정합니다. source/ladder.js에서 기존 단계의 설정을 복원합니다. source/starts.json에는 사용자가 제공한 오프닝북의 유불리 번호 4(동등) 수순 236개가 있습니다. 5수까지의 좌표만 포함합니다.
