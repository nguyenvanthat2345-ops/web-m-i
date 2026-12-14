import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Đã có lỗi hiển thị ngoài ý muốn.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto my-16 max-w-lg rounded-2xl border border-hairline bg-surface p-8 text-center">
          <h2 className="font-editorial text-2xl font-semibold text-ink">
            Nostaldern gặp sự cố nhỏ
          </h2>
          <p className="mt-2 text-xs text-ink-secondary">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-xl bg-season px-5 py-2.5 text-xs font-semibold"
          >
            Tải lại trang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
