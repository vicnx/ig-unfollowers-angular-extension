import { Component, computed, inject } from '@angular/core';
import { ScannerService } from '../../services/scanner.service';

/**
 * Componente ScannerControls:
 * Gestiona el botón de inicio de auditoría, la barra de progreso reactiva con degradado Instagram,
 * el botón interactivo de pausar/reanudar y la cuadrícula de métricas en tiempo real.
 * Emplea computed signals de Angular 18 para la etiqueta de estado reactiva.
 */
@Component({
  selector: 'app-scanner-controls',
  standalone: true,
  imports: [],
  templateUrl: './scanner-controls.component.html',
  styleUrl: './scanner-controls.component.scss',
})
export class ScannerControlsComponent {
  readonly scanner = inject(ScannerService);

  /**
   * Signal computada con el texto descriptivo del estado actual.
   */
  readonly statusLabel = computed(() => {
    const status = this.scanner.status();
    if (status === 'scanning') {
      if (this.scanner.percentage() >= 100) {
        return this.scanner.isMockMode() ? 'Prueba completada (Mock)' : 'Auditoría completada';
      }
      return this.scanner.isPaused() ? 'Escaneo pausado' : 'Escaneando cuentas...';
    }
    if (status === 'unfollowing') {
      if (this.scanner.unfollowStopped()) return 'Proceso detenido';
      if (!this.scanner.isActiveProcess()) return 'Proceso completado';
      return this.scanner.isPaused() ? 'Unfollow pausado' : 'Dejando de seguir...';
    }
    return 'Auditoría finalizada';
  });

  /**
   * Tiempo estimado (en segundos) para dejar de seguir a los usuarios seleccionados.
   * Se recalcula reactivamente cuando cambia la selección o los timings.
   */
  readonly estimatedUnfollowEta = computed(() =>
    this.scanner.estimateUnfollowSeconds(this.scanner.selectedUsers().length)
  );

  /** Proxy del método estático para usarlo en el template. */
  formatEta(secs: number): string {
    return ScannerService.formatEta(secs);
  }
}
