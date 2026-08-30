import { History, Plus, Settings } from 'lucide-react';

type DrawerName = 'history' | 'settings';

interface TopBarProps {
	title: string;
	activeDrawer: DrawerName | null;
	onCreateChat: () => void;
	onToggleDrawer: (drawer: DrawerName) => void;
}

export function TopBar({
	title,
	activeDrawer,
	onCreateChat,
	onToggleDrawer,
}: TopBarProps) {
	return (
		<header className="topbar">
			<div className="titleBlock">
				<h1>{title}</h1>
			</div>
			<div className="topbarActions">
				<button className="iconButton" title="New Chat" onClick={onCreateChat}>
					<Plus size={15} />
				</button>
				<button
					className={`iconButton ${activeDrawer === 'history' ? 'active' : ''}`}
					title="History"
					onClick={() => onToggleDrawer('history')}
				>
					<History size={15} />
				</button>
				<button
					className={`iconButton ${activeDrawer === 'settings' ? 'active' : ''}`}
					title="Settings"
					onClick={() => onToggleDrawer('settings')}
				>
					<Settings size={15} />
				</button>
			</div>
		</header>
	);
}
