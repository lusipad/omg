within ;
package GouyuanCutFeed "按刀具反力与剩余移动质量跟踪进给"
  extends Modelica.Icons.Package;

  model TrackingAxis "带切削反力和累计减重的直驱丝杠轴"
    extends GouyuanContour.TrackingAxis;
    Modelica.Blocks.Interfaces.RealInput forceN(unit="N") "沿此轴正向施加到移动端的广义力";
    Modelica.Blocks.Interfaces.RealInput removedMassKg(unit="kg", min=0) "已从本轴起始移动质量移除的质量";
    Modelica.Mechanics.Translational.Sources.Force load(useSupport=false);
  equation
    // 切屑离开时保持滑台速度。移项后 (tableMassKg - removedMassKg)*a = F_screw + forceN。
    load.f = forceN + removedMassKg*table.a;
    connect(load.flange, table.flange_b);
  end TrackingAxis;

  annotation(version="1.0.0",uses(GouyuanContour(version="1.0.0"),GouyuanMotor(version="1.0.0"),
    Gouyuan(version="1.0.0"),Modelica(version="4.0.0")));
end GouyuanCutFeed;
