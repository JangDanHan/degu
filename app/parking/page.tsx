import { ParkingPage } from '@/components/parking-page'
import { loadVisitDataset } from '@/lib/data-loader'

export const metadata = {
  title: '주차 등록 기록 | 공연의 그림자',
  description: '올림픽공원 주차장별 과거 혼잡도 등록 기록을 조회합니다.',
}

export default function Page() {
  const dataset = loadVisitDataset()
  return (
    <ParkingPage
      parkingRecords={dataset.parkingRecords}
      manifest={dataset.manifest}
      mode={dataset.mode}
    />
  )
}
