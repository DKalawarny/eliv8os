import { useState } from 'react'
import Directions from './Directions'

/**
 * Dev-only design check for the directions screen. No session, no model:
 * a sample person, and a pick only shows which one was chosen.
 * ⚠️ The sample is invented for the design check and is nobody real.
 */
const SAMPLE = {
  offered: [
    { key: 'a', title: 'Small repairs for people who already ask you', from: 'neighbours ask me to fix things',
      fits: 'People already come to you, so the first customers are people you know.',
      asks: 'Evenings and some weekends, and saying a price out loud.' },
    { key: 'b', title: 'Back to running a store, on your hours', from: 'four years as a store manager',
      fits: 'You ran the schedule and the ordering, which is the part most shops struggle to fill.',
      asks: 'Finding an employer who will agree to the hours you need.' },
    { key: 'c', title: 'Selling the bread you bake', from: 'I bake every weekend',
      fits: 'You bake already and people have asked where to get a loaf.',
      asks: 'Your quiet Saturdays, which you said are how you rest.' },
  ],
  lean: 'b',
  lean_why: 'It is the one closest to the steady month you said you want.',
  chosen: null,
}

export default function PreviewDirections() {
  const [picked, setPicked] = useState(null)
  return (
    <>
      {picked && <p style={{ position: 'fixed', top: 8, right: 8, background: '#000', color: '#fff', padding: 8, zIndex: 9 }}>Picked: {picked}</p>}
      <Directions dirs={SAMPLE} onBuild={(k, own) => setPicked(`${JSON.stringify(k)}${own ? ` + own: ${own}` : ''}`)} onBack={() => setPicked('kept as is')} />
    </>
  )
}
