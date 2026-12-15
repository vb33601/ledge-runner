import LevelRunner from '@/components/level-runner/LevelRunner';

export default function Home() {
  return (
    <main className="page">
      <header className="title">
        <h1>Ledge Runner</h1>
        <p>Seven ledges, one runner. Beat the clock, stomp the spikers, climb the boards.</p>
      </header>
      <LevelRunner />
    </main>
  );
}
