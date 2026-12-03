import { useState } from "react";
import { NavLink } from "react-router-dom";
import { Clock3, LayoutGrid, Wallet } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";

export function Layout({ children, onLogout, user }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="app-shell">
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={onLogout}
        user={user}
      />
      <div className="app-shell-content">
        <Header onMenuClick={() => setSidebarOpen(true)} user={user} />
        <main className="app-main">
          <div className="app-content-wrap">{children}</div>
        </main>
      </div>
      <nav className="app-bottom-nav" aria-label="Navegación principal">
        <NavLink to="/deliveries" className={({ isActive }) => isActive ? "app-bottom-link active hours" : "app-bottom-link hours"}>
          <Clock3 size={22} strokeWidth={2} /><span>Horas</span>
        </NavLink>
        <NavLink to="/dashboard" className={({ isActive }) => isActive ? "app-bottom-link active home" : "app-bottom-link home"}>
          <LayoutGrid size={24} strokeWidth={2.2} /><span>Inicio</span>
        </NavLink>
        <NavLink to="/expenses" className={({ isActive }) => isActive ? "app-bottom-link active expenses" : "app-bottom-link expenses"}>
          <Wallet size={22} strokeWidth={2} /><span>Gastos</span>
        </NavLink>
      </nav>
    </div>
  );
}
