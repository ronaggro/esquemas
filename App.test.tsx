import { render, screen } from '@testing-library/react';
import App from './App';

test('renders the main app component', () => {
  render(<App />);
  const mainElement = screen.getByText(/skemaker/i);
  expect(mainElement).toBeInTheDocument();
});
