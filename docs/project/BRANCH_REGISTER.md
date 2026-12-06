# Branch register — 2026-12-06 KST

25개 원격 브랜치를 GitHub Compare로 F 코드 검증 SHA `180f4b05b37bbe87d7426dee3c0840f999389d23`와 비교했다. 원격 open PR 0건. Vercel 프로젝트의 환경변수는 값 없이 범위만, 최근 배포 100건만 검토했다. 로컬 미푸시 작업/더 오래된 배포/별도 프로젝트 및 alias는 전수 검증하지 않았으므로 삭제 안전성을 보증하지 않는다. 조사 중 A-2 HEAD가 이동했다. 통합 직전에 반드시 다시 조회한다.

| Branch | 조사 HEAD (복구용) | Ahead / behind (F 기준) | 분류 | 근거 |
|---|---|---:|---|---|
| `main` | `e43d74a7d67764aef19cbc6a7b9af8bb64f9d7a0` | 0 / 173 | KEEP | 기본 브랜치; 출시 승인 전 변경 금지 |
| `claude/nazir-integration` | `188cd74fbe1f49ff730d0774e2c65962605f34c8` | 0 / 17 | KEEP | 공식 통합; Preview 전용 env 14개 |
| `track-f/protected-rehearsal-candidate` | `180f4b05b37bbe87d7426dee3c0840f999389d23` | 0 / 0 | KEEP | F 검증 기준 및 보호 Preview; 전용 env 30개 |
| `claude/nazir-a1-customer-frontend` | `1b4ce9d3d1397e5a3ae3f7417d1d275491f20f68` | 25 / 17 | KEEP | A-1 활성; 전용 env 25개 |
| `claude/nazir-admin-frontend-l6iztz` | `5c88e9a0898271e03f291557e54c47915c8e0efe` | 15 / 17 | KEEP | A-2 활성; 최근 배포 존재; 감사 중 HEAD 변경 |
| `gpt/nazir-track-b-performance-data` | `d6db598a63c6662e9725b6ceadac677985bfaf68` | 9 / 103 | KEEP | 공연 데이터 및 A-1 인수인계; 고유 커밋 |
| `gpt/nazir-track-c-operations` | `9514a64d7a2fcb0a7d601399b6b946a15506e530` | 24 / 74 | KEEP | 독립 작업 종료, 정책 및 승인 근거 보존; 고유 커밋 |
| `gpt/nazir-track-d-external` | `b636bbd139e1bd65b34d5c5e1e317eee08293e2c` | 8 / 126 | KEEP | D 외부 계약 및 환경 이력; 고유 커밋 |
| `gpt/nazir-step9-outbox` | `6942516e472e9d282da2320311ccc98ef0ccf3ab` | 0 / 99 | KEEP | 전용 env 7개 및 Sheets pilot 의존 |
| `claude/elegant-pasteur-i0mjlt` | `604fe6f0b65615b32c16478e805a0c51369dfe95` | 1 / 147 | REVIEW | 고유 커밋 검토 전 삭제 금지 |
| `claude/vigilant-bardeen-h47xhi` | `92d1f430ddf29dcebfefbfadf6dc097dc321d46a` | 1 / 173 | REVIEW | 고유 커밋 검토 전 삭제 금지 |
| `claude/nazir-step6-sandbox-final` | `cdcda36357c1ba6b673269f6b576aa603fd73e46` | 20 / 118 | REVIEW | 선별 통합 원본, G 결제 이력 보존 |
| `track-f/order-limit-10` | `30cb3404dfd7cc591533ba0ab5ed02b458f40bb4` | 0 / 24 | REVIEW | 포함됐으나 최근 배포 의존 확인 후 정리 |
| `track-f/private-ops-batch` | `f70b3f67fcb78159ac63c4fed97a840164b67c84` | 0 / 9 | REVIEW | 포함됐으나 최근 배포와 복구 기준 확인 후 정리 |
| `track-f/step6-selective` | `e443198c99fe781e7e6543bef115b705d78dfb` | 0 / 46 | REVIEW | 포함됐으나 최근 배포 의존 확인 후 정리 |
| `claude/amazing-noether-2z1zrh` | `6d8ea329984cac5d2443e2192e4ac90abdbadee9` | 0 / 172 | CANDIDATE | 병합 이력 포함; 미푸시·배포 확인 필요 |
| `claude/epic-ptolemy-vy178w` | `b584b4b93632b1ef70f99abc6a52f2ed5efc249d` | 0 / 167 | CANDIDATE | 동일 |
| `claude/funny-cori-fg2com` | `1fc576885e3e053e5700201f85e55db0c4615f1c` | 0 / 174 | CANDIDATE | 동일 |
| `claude/nazir-step4-handoff-i4nkdl` | `2996b432ff412a4f4a77e48262f58877b9910be8` | 0 / 159 | CANDIDATE | 동일 |
| `claude/nazir-step6-payments` | `1e50583646d2768fd3041a3ecc7ddc67ab6dee97` | 0 / 108 | CANDIDATE | 동일 |
| `claude/nifty-heisenberg-awbjwi` | `0f9a299014836dc560f7516ded4ef6646fb9677c` | 0 / 183 | CANDIDATE | 동일 |
| `claude/pensive-allen-5djvof` | `8b27bb345b86d0bba90da46c7ee9f8328ba6588f` | 0 / 147 | CANDIDATE | 동일 |
| `gpt/nazir-integration-step6-7` | `76e984f7b4150d3421ad86e21006bc06a12e47d6` | 0 / 103 | CANDIDATE | 동일 |
| `gpt/nazir-step7-orders` | `5925e44035ff585b4a6d2b597665fbb84d38d8b5` | 0 / 111 | CANDIDATE | 동일 |
| `gpt/nazir-step8-admin` | `26e428d0ea83fb989b391c419ef19ac35e73749a` | 0 / 109 | CANDIDATE | 동일 |

KEEP 9개, REVIEW 6개, CANDIDATE 10개. CANDIDATE 10개는 고유 커밋 0, 원격 open PR 없음, 최근 100개 배포 및 조회한 전용 환경변수에서 의존성 미발견. 삭제 완료가 아니다. GitHub 연결에 branch-delete 기능 없음. 기존 A 세션·로컬 미푸시 작업·배포 alias/과거 기록·환경변수 확인 후 사용자 승인으로 실제 정리한다. F 후보의 검증 SHA는 삭제/이동하지 말고 새 문서 커밋과 분리해 기록한다.

## 정리 절차

1. `git fetch --all --prune`; 활성 세션의 미푸시 작업 확인. 각 원격 HEAD가 표와 동일한지 대조하고 `git merge-base --is-ancestor <tip> <검증된-보존-tip>`를 다시 실행한다. 고유 커밋이 있거나 HEAD가 이동하면 중단한다.
2. Vercel 브랜치별 환경변수, 배포 alias, 연결된 환경, 다른 프로젝트와 복구 필요 여부를 확인한다. Step9와 A/F의 활성 환경은 보존한다. 다른 트랙의 정본/승인 이력은 유지한다.
3. 승인된 후보만 복구 가능한 태그/별도 보존 ref로 기록한 후 삭제; 원격 삭제는 별도 승인 및 Git 클라이언트로 수행한다. 삭제 명령 예: `git push origin --delete <승인된-branch>`. 복구 예: `git push origin <기록된-전체-SHA>:refs/heads/<branch>` (대상 SHA가 보존되어 있을 때만).
4. main/공식 integration/F 보호 후보/A-1/A-2는 삭제 또는 강제 이동하지 않는다. 통합 QA와 승인 후 B/C/Step9 및 이전 F의 보존 범위를 재평가한다. force push 금지.
