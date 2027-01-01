# 수담 4.2.3 · 렌주 웹앱

[웹에서 대국하기](https://khflower.github.io/sudam/) · [연구판 열기](https://khflower.github.io/sudam/study.html) · [전체 소스 다운로드](https://khflower.github.io/sudam/Sudam-4.2.3-source.zip)

수담은 15×15 렌주 오목 앱입니다. 1~23단계는 자체 Rust 엔진을 사용합니다. 기본 난이도는 15단계입니다. 별도 옵션인 랩피와 모든 단계의 힌트에는 Rapfi 0.45.2를 사용합니다. 브라우저의 Web Worker가 기기 안에서 계산합니다. 모듈과 모델 파일은 처음 사용할 때 내려받습니다.

## 연구판 4.2.3

판 위 승패 표시는 이기는 색을 기준으로 합니다. B36은 흑승, W36은 백승이며 해당 착수를 포함한 엔진의 예상 수입니다. 렌주에딧으로 내보낼 때 기본으로 포함합니다. 기존 글자가 있으면 보존하고 해당 국면 메모에 승패를 추가합니다. 100수 이상은 B+ 또는 W+와 메모를 사용합니다. 저장된 평가가 없는 단순 예상 수순의 뒷부분에 임의의 숫자를 붙이지 않습니다.

### 4.2.2 후보별 평가

후보별 마지막 평가를 기보에 보존합니다. 현재 계산한 후보 외에도 기보의 다음 국면에서 확인된 점수와 이전 평가를 구분해 표시합니다. 상대 차례에서 패배가 나온 자리는 한 수 전의 승리 후보로 연결합니다. 한 가지 방어만 반박되면 그 수에만 패배를 표시하고, 전체 국면은 다른 방어를 확인하도록 남겨 둡니다. 자동 연구는 저장된 승리 수순부터 다시 평가합니다. 저장 파일의 판정을 엔진에 주입하지 않습니다.

### 4.2.1 전술 판독기

연구판의 VCT 검사와 자동 연구에서 쓰는 Quintet에 수담의 간접 방어 보완(rif_rays1)과 삼 판정 보완(strict-three)을 적용했습니다. 금수로 끝나는 위협에서 흑의 간접 대응이 방어점의 합법성을 바꿀 수 있는지 재검사합니다. 삼을 연장하면서 동시에 오목을 완성하는 수는 삼의 근거에서 제외합니다. 이전 버전의 기보는 보존되며, 기존 VCT 결과는 해당 국면에서 VCT 검사를 다시 실행해 갱신할 수 있습니다. 일반 대국 엔진과 랩피의 평가기는 그대로입니다.

간접 방어 회귀 검사는 소스 최상위 폴더에서 `cargo test --manifest-path vendor/Quintet/Cargo.toml --locked --release --lib indirect_j8_restores_h7`로 실행할 수 있습니다.


상단의 **연구판**에서 현재 판의 수순을 복사하거나 마지막에 본 연구 기보를 엽니다. 수순을 거슬러 올라가 다른 위치를 누르면 기존 분기에 새 갈래가 생깁니다. 자리 표시와 국면별 메모, 폴더, 즐겨찾기, 이전 버전과 휴지통을 지원합니다. 좌표 입력에는 공백 없는 수순 또는 렌주노트 주소를 쓸 수 있습니다.

- 무한 분석은 한 국면에서 시간 제한을 해제합니다. 최대 탐색 깊이 또는 종국에 도달하거나 사용자가 멈추면 종료합니다. 판에 다른 수를 두면 새 자리에서 분석을 다시 시작합니다. 분석 설정에서 후보 수, 해시 메모리, 점수 기준을 바꿀 수 있습니다.
- 자동 연구는 랩피의 추천 수순을 따라 서로 다른 국면을 분석합니다. 결과를 엔진의 작업용 데이터베이스에서 다시 사용하고, 방어와 대안 후보를 비교하면서 목표 국면을 재평가합니다. 개별 방문에는 탐색 시간을 배분합니다. 목표 지정 후 직접 수를 더 둔 뒤 역분석을 실행해도 됩니다. 분석을 멈추면 작업용 메모리는 해제되고 기보에 추가한 분기와 평가가 남습니다.
- M은 엔진의 승패 표시이며 예상 수순은 도중에 끝날 수 있습니다. 대응 채우기는 주요 방어 후보를 최대 다섯 개씩 살핍니다. VCT 검사는 Quintet의 탐색과 트리 확인을 거쳐 수순을 저장합니다. 탐색량과 트리 전개에 상한이 있으며 패스나 모든 방어를 포함한 완전한 증명은 보장하지 않습니다.
- 기보는 이 브라우저의 IndexedDB에 자동 저장됩니다. 수담 파일은 버전이 있는 JSON으로 구성되며 지원하는 브라우저에서는 gzip으로 압축합니다. 렌주에딧 호환 파일은 SeqTree 형식이며 수순, 메모, 표시와 현재 위치를 담습니다. AI 평가를 포함하려면 수담 파일로 백업하세요. 파일당 최대 64 MiB, 최대 30만 개의 노드를 지원합니다. 휴지통을 제외한 전체 기보 백업도 가능합니다.
- Google Drive 연결은 선택 사항이며 현재 테스트 계정에 한해 동작합니다. 별도 웹 서버 없이 Google Identity Services와 Drive API를 사용합니다. 자동 백업은 사용자가 켠 탭과 기보에서 연결이 유효한 동안 동작합니다. 다른 배포 도메인에서는 source/study/drive.js의 웹 클라이언트 ID와 Google 승인 원본을 직접 설정하세요. 비밀 키를 브라우저에 넣지 마세요. [개인정보 처리](https://khflower.github.io/sudam/privacy.html)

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

- [Quintet](https://github.com/renju-note/quintet/tree/a83c467482c643f7940c53dac08c4f77f9a4a148) © 2020 Renju Note, MIT. 수담은 기존 wasm-bindgen 인터페이스 대신 전용 WebAssembly 진입점과 트리 전개 코드를 추가했습니다. 소스와 저작권 표시는 vendor/Quintet, 의존성 라이선스는 하위 licenses 폴더에 있습니다. 이 모듈은 Rust 1.91.1로 빌드했습니다.

## 웹 빌드

소스 ZIP을 풀고 최상위 폴더에서 실행하세요. Linux, Python 3, Rust 1.101.0, CMake 3.31.6, Make, Emscripten 7.0.5 환경에서 만들었습니다. emsdk_env.sh를 먼저 활성화하세요.

```sh
rustup target add wasm32-unknown-unknown
bash source/build.sh
bash source/build-extra.sh
bash rapfi-build.sh
CARGO_TARGET_DIR="$PWD/target" RUSTFLAGS="-C link-arg=-zstack-size=4194304" cargo build --manifest-path vendor/Quintet/Cargo.toml --release --locked --lib --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/quintet.wasm source/quintet.wasm
python3 source/package.py
python3 -m http.server 8080 --directory pages
```

브라우저에서 http://localhost:8080/ 을 엽니다. GitHub Pages에서는 pages 폴더의 내용물을 게시합니다. 사이트의 소스 다운로드 주소를 다른 곳으로 바꾸려면 source/game.js에서 링크를 변경하세요.

source/engine.rs, graph.rs, neural.rs와 가중치 파일이 수담의 WebAssembly 모듈 두 개를 만듭니다. vendor/Rapfi와 vendor/Networks를 사용해 Rapfi의 JS, WASM, 데이터 파일을 생성합니다. source/worker.js에서 렌주 규칙과 한 수 제한 시간 3초를 지정합니다. source/ladder.js에서 기존 단계의 설정을 복원합니다. source/starts.json에는 사용자가 제공한 오프닝북의 유불리 번호 4(동등) 수순 236개가 있습니다. 5수까지의 좌표만 포함합니다.
