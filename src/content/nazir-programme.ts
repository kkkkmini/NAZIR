// https://www.nazir.cloud/about/characters
export const characterDescriptions: Partial<Record<string, string>> = {
  aaron: "신앙과 재능 모두 완벽해 보였던 청년. 이해할 수 없는 실패를 통해 진정한 사명을 발견해 간다.",
  chunsik: "아론의 나지르학교 동기이자 가장 친한 친구. 자신을 가장 보통의 청년이라고 소개하는 평범한 인물이다.",
  eric: "아론이 졸업 이후 만나게 되는 친구. 장난기가 많고 짓궂지만, 내면에는 깊은 생각을 지닌 인물이다.",
  paul: "아론이 졸업 이후 만나게 되는 친구. 의젓하고 어른스러운 분위기를 가졌으나 은근히 엉뚱한 면모도 지닌 입체적인 인물이다.",
  hannah: "아론과 같은 나지르학교 동기. 소심하고 조용하지만 누구보다 따뜻한 마음씨를 가졌으며, 무너진 아론을 위해 눈물로 기도한다.",
  nana: "아론이 졸업 이후 만나게 되는 친구. 밝고 명랑한 성격으로, 친구들 사이를 조율하는 따뜻한 인물이다.",
  kai: "어린 나이에 부와 명예를 쟁취한 인물. 세속적인 성공에만 관심이 있으나 자기 사람을 잘 챙기는 의리도 가진 인물이다.",
  lucy: "카이의 여자친구. 아름다운 외모를 가졌지만 세상 물정을 모르는 어린 인물이다.",
  dera: "카이 무리 중 한 사람. 강한 인상과 기를 가졌지만 남모를 상처를 지닌 입체적인 인물이다.",
  demon: "카이 무리 중 한 사람. 삼류 래퍼로 허세가 가득하다.",
  adi: "아론의 나지르학교 선배이다. 졸업 이후 카이 무리와 어울리며 방황하는 삶을 산다.",
  rai: "사업 실패 이후 이혼을 당하고 노숙 생활을 전전하던 인물.",
  sera: "세상을 떠들썩하게 했던 마약 조직의 간부 출신이다.",
  john: "노벨상 후보에 올라갔던 유명한 무신론자 과학자.",
};

// https://www.nazir.cloud/about/praysound
export const praysoundIntro = [
  "Praysound는 세상 모든 아픔에 하나님의 위로를 전달하는 매개가 되어 궁극적으로 영혼 구원의 사명을 이루는 사역팀입니다.",
  "앞으로 Praysound는 — 실패를 지나온 사람에게 다시 일어설 용기를 / 상처 입은 사람에게 하나님의 위로를 / 길을 잃은 사람에게 그 언젠가 말씀하신 부르심의 기억을 선물하고 싶습니다. <나지르>는 그 선물입니다.",
];

// Selected production milestones. Show dates and sales come from the booking catalog.
// https://www.nazir.cloud/process/schedule
export const productionTimeline = [
  { date: "2026.01.12–06.28", title: "대본 작업" },
  { date: "2026.01.26–06.16", title: "뮤지컬 넘버 제작" },
  { date: "2026.03.12–03.14", title: "뮤지컬 넘버 가이드 녹음 송캠프" },
  { date: "2026.03.12–07.15", title: "뮤지컬 넘버 편곡, 악보 채보" },
  { date: "2026.04.23–04.24", title: "1차 배우 오디션" },
  { date: "2026.05.24", title: "전체 스태프 및 배우 회의" },
  { date: "2026.05.30", title: "2차 배우 오디션" },
  { date: "2026.07.15–07.18", title: "뮤지컬 넘버 보컬 본 녹음 송캠프" },
  { date: "2026.08.04–08.07", title: "전체 인원 여름 합숙" },
  { date: "2026.09.01부터", title: "학기 중 배우 연습 진행" },
];

// https://www.nazir.cloud/people?tab=스탭진
export const productionStaff = [
  "김은성", "장시은", "안새진", "한소원", "백현우", "조은빈", "최서정", "임은혜", "구정서", "오주형",
  "강민규", "김태범", "배유미", "봉승빈", "봉종빈", "주찬영", "최요한", "이시온", "김승원",
];

type ProductionCreditGroup = {
  title: string;
  entries: { role: string; name: string }[];
  teams?: ProductionCreditGroup[];
};

export const productionCreditGroups: ProductionCreditGroup[] = [
  {
    title: "연출팀",
    entries: [
      { role: "연출", name: "권도원" },
      { role: "조연출", name: "전지우" }
    ],
    teams: [
      {
        title: "안무팀",
        entries: [
          { role: "안무감독", name: "이하늘" },
          { role: "안무협력", name: "박명인" }
        ]
      },
      {
        title: "음악팀",
        entries: [
          { role: "음악감독", name: "정은수" },
          { role: "작사·작곡", name: "정은수" },
          { role: "메인건반·밴드마스터", name: "봉종빈" },
          { role: "프로듀서", name: "봉승빈" },
          { role: "믹싱 엔지니어", name: "김시온" },
          { role: "세컨건반", name: "주찬영" },
          { role: "바이올린", name: "이시온" },
          { role: "첼로", name: "배유미" },
          { role: "베이스", name: "김태범" },
          { role: "기타", name: "강민규" },
          { role: "드럼", name: "최요한" }
        ]
      }
    ]
  },
  {
    title: "무대팀",
    entries: [
      { role: "무대감독", name: "김예령" },
      { role: "무대 디자인", name: "남화정" },
      { role: "제작팀원", name: "박주리" }
    ],
    teams: [
      {
        title: "조명팀",
        entries: [
          { role: "조명감독", name: "박주은" },
          { role: "조명 오퍼레이터", name: "이선우" }
        ]
      },
      {
        title: "의소품팀",
        entries: [
          { role: "팀장", name: "김가은" },
          { role: "팀원", name: "오주형, 김수안" }
        ]
      },
      {
        title: "음향팀",
        entries: [
          { role: "음향감독", name: "김시온" },
          { role: "팀원", name: "김승원" }
        ]
      }
    ]
  },
  {
    title: "기획팀",
    entries: [
      { role: "기획대표", name: "전한희" },
      { role: "회계", name: "김은성" },
      { role: "기획팀원", name: "장시은, 안준상, 이화정" }
    ],
    teams: [
      {
        title: "디자인팀",
        entries: [
          { role: "팀장", name: "정은민" },
          { role: "팀원", name: "구정서, 이지원" }
        ]
      },
      {
        title: "홍보팀",
        entries: [
          { role: "팀장", name: "홍빛" },
          { role: "부팀장", name: "임은혜" },
          { role: "팀원", name: "이주향, 김건, 박예빈" }
        ]
      }
    ]
  },
  {
    title: "미디어팀",
    entries: [
      { role: "팀장", name: "김수연" },
      { role: "부팀장", name: "안새진" },
      { role: "팀원", name: "백현우, 한소원, 조은빈, 최서정" }
    ]
  },
  {
    title: "신앙팀",
    entries: [
      { role: "팀장", name: "이하늘" },
      { role: "팀원", name: "양다인, 신현택" }
    ]
  }
];
