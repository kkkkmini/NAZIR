// https://www.nazir.cloud/about/characters
export const characterDescriptions: Partial<Record<string, string>> = {
  aaron: "신앙과 재능 모두 완벽해 보였던 청년. 오디션 탈락 이후 무너진 시간을 지나지만, 자신의 진정한 사명 앞에 다시 돌아오게 된다.",
  hannah: "아론이 졸업 이후 만나게 되는 친구. 소심하고 조용하지만 누구보다 따뜻한 마음씨를 가졌으며, 무너진 아론을 위해 눈물로 기도한다.",
  nana: "아론이 졸업 이후 만나게 되는 친구. 밝고 명랑한 성격으로, 친구들 사이를 조율하는 따뜻한 인물이다.",
  paul: "아론이 졸업 이후 만나게 되는 친구. 의젓하고 어른스러운 분위기를 가졌으나 은근히 엉뚱한 면모도 지닌 입체적인 인물이다.",
  kai: "어린 나이에 부와 명예를 얻은 연예인. 성공과 욕망에 관심이 많지만, 자기 사람을 챙기는 의리도 가진 인물이다.",
  rai: "노숙 생활을 하며 삶의 끝자락에 서 있던 인물. 모든 것을 포기하려던 순간, 아론의 버려진 악보를 보고 은혜받고 거듭난 삶을 살아간다.",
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

export const productionCreditGroups = [
  {
    title: "연출·안무",
    entries: [
      { role: "연출", name: "권도원" },
      { role: "조연출", name: "전지우" },
      { role: "안무감독", name: "이하늘" },
      { role: "안무협력", name: "박명인" },
    ],
  },
  {
    title: "음악",
    entries: [
      { role: "음악감독", name: "정은수" },
      { role: "메인건반·밴드마스터", name: "봉종빈" },
      { role: "프로듀서", name: "봉승빈" },
      { role: "세컨건반", name: "주찬영" },
      { role: "바이올린", name: "이시온" },
      { role: "첼로", name: "배유미" },
      { role: "베이스", name: "김태범" },
      { role: "기타", name: "강민규" },
      { role: "드럼", name: "최요한" },
    ],
  },
  {
    title: "무대·조명·의소품·음향",
    entries: [
      { role: "무대감독", name: "김예령" },
      { role: "무대 디자인", name: "남화정" },
      { role: "무대 제작", name: "이수안, 박주리" },
      { role: "조명감독", name: "박주은" },
      { role: "조명 오퍼레이터", name: "이선우" },
      { role: "의소품팀장", name: "김가은" },
      { role: "의소품", name: "오주형" },
      { role: "음향감독", name: "김시온" },
      { role: "음향", name: "김승원" },
    ],
  },
  {
    title: "기획·디자인·홍보",
    entries: [
      { role: "기획대표", name: "전한희" },
      { role: "회계", name: "김은성" },
      { role: "기획", name: "장시은, 안준상, 이화정" },
      { role: "디자인팀장", name: "정은민" },
      { role: "디자인", name: "구정서, 이지원" },
      { role: "홍보팀장", name: "홍빛" },
      { role: "홍보", name: "임은혜, 이주향, 김건, 박예빈" },
    ],
  },
  {
    title: "미디어",
    entries: [
      { role: "팀장", name: "김수연" },
      { role: "부팀장", name: "안새진" },
      { role: "팀원", name: "백현우, 최서정, 한소원, 조은빈" },
    ],
  },
  {
    title: "신앙",
    entries: [
      { role: "팀장", name: "이하늘" },
      { role: "팀원", name: "양다인, 신현택" },
    ],
  },
];
