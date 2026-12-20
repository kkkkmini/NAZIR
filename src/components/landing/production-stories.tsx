import { directorLetter, praysoundSlides } from "@/content/nazir-assets";
import { praysoundIntro, productionTimeline } from "@/content/nazir-programme";
import { ProgrammeGallery } from "./programme-gallery";
import styles from "./programme.module.css";

export function ProductionStories() {
  return <div className={styles.stories}>
    <div className="lg:col-start-2 lg:row-start-1 min-w-0">
      <ProgrammeGallery title="Praysound 이야기" slides={praysoundSlides} />
    </div>
    <div>
      <h3>PRAY SOUND</h3>
      {praysoundIntro.map(p=><p key={p}>{p}</p>)}
      <details>
        <summary>제작 연혁 전체 보기</summary>
        <ol>{productionTimeline.map(({date,title})=><li key={title}><time>{date}</time>{title}</li>)}</ol>
      </details>
    </div>
  </div>;
}

export function Letter() {
  return <section className={styles.letter} aria-label="리더의 편지">
    <p>리더의 편지</p>
    <h2 className="nazir-hero-copy">사명을 지닌 모든 분들께</h2>
    <p>사랑하는 당신께 ‘PRAY SOUND’의<br/>뮤지컬 [나지르]를 소개합니다.</p>
    <details id="leader-letter">
      <summary>편지 읽기</summary>
      <div>
        <p>나지르(Nazir)는 나실인(Nazarite)의 어원으로 ‘구별된 자’, ‘분리된 자’, 또는 ‘헌신된 자’를 뜻합니다. 하나님 앞에 구별되고 헌신되길 원하는 삶 가운데 찾아온 실패와 좌절 속에, 여전히 함께하시는 그분의 선하신 섭리를 노래하고 싶습니다.</p>
        <blockquote>“한 사람이면 패하겠거니와 두 사람이면 맞설 수 있나니 세 겹 줄은 쉽게 끊어지지 아니하느니라” (전도서 4:12)</blockquote>
        <p>감히 부탁드리고 싶습니다. 모두 PRAY SOUND와 Nazir가 되어주세요. 하나님의 사람들이 모이면 그 안에는 힘이 있습니다. 하나님의 위로가 필요한 모든 영혼들에게 그 위로를 전하는 사역에 함께하여 주세요.</p>
        <p>사명을 찾는 길에는 많은 수고와 어려움이 따르는 것 같습니다. 보이지 않고 알 수 없는 길에 ‘한 걸음’을 내딛는 것, 저희는 수많은 사명자들의 그 무모하고 거룩한 ‘한 걸음’들이 모여 하나님의 꿈이 이루어진다고 믿습니다.</p>
        <p>그 믿음으로, 소망과 열정을 품은 청년들이 모였습니다. 저희는 길감자 장사를 진행하고, 다가오는 학기에는 뮤지컬 넘버 공연을 준비하며 이 무대가 세워질 수 있도록 한 걸음씩 내딛고 있습니다. 하지만 그것들만으로 길을 이루기엔 넘어야 할 산이 너무나도 높습니다. 이 자리에서 저희의 ‘한 걸음’에 함께해 주시기를, 두렵고 떨리는 마음으로 기도와 후원을 부탁드립니다.</p>
        <p className="text-right">세상 모든 아픔 가운데<br/>하나님의 위로를 전달하는 매개 PRAY SOUND</p>
      </div>
    </details>
    <details><summary>원본 편지 보기</summary><ProgrammeGallery title="리더의 편지" slides={directorLetter}/></details>
  </section>;
}