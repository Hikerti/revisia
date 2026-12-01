import { Component, type ErrorInfo, type ReactNode } from 'react';
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    console.error('GR: render failed');
  }
  render() {
    return this.state.failed ? (
      <main className="loading-screen">
        <div role="alert">
          <h1>Не удалось открыть приложение</h1>
          <p className="muted">Данные на сервере сохранены. Обновите страницу.</p>
          <button className="button button-primary" onClick={() => location.reload()}>
            Обновить страницу
          </button>
        </div>
      </main>
    ) : (
      this.props.children
    );
  }
}
