import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '../components/states';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState icon={Compass} title="Page not found" body="That address doesn’t match a page. Use Ctrl+K to jump anywhere." action={<Button asChild variant="primary"><Link to="/">Go to Overview</Link></Button>} />
    </Card>
  );
}
